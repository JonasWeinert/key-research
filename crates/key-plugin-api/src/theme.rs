//! Themes (plugins.md §4.2): which `--kx-*` tokens a theme may set and with what values, the
//! typed values of component slots, WCAG contrast, and the compiler that turns a plugin's
//! light/dark pair into the custom properties the shell applies. A theme is never CSS: every
//! value is checked here, and the shell writes only custom properties from the result.
use crate::{Appearance, FontRole, ModeFlags, SlotProperty, Theme, ThemeMode};
use serde::Serialize;
use std::collections::BTreeMap;

/// What kind of value a themable token takes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TokenKind {
    /// A colour: hex, `rgb()`, `hsl()`, `oklch()`, `oklab()` or `transparent`.
    Color,
    /// `none` or up to four shadows of plain lengths and a colour.
    Shadow,
    /// A length in px from the ui-standards scale (spacing, radii).
    Length,
    /// A font weight, 100 to 900 in steps of 100 (modes only).
    Weight,
}

use TokenKind::{Color, Length, Shadow, Weight};

/// Every `--kx-*` token of `native.css` a theme may set, with its kind. Together with
/// [`FIXED_TOKENS`] this covers every token of the three theme blocks (a test reads
/// `native.css` and fails when one is missing).
pub const THEME_TOKENS: &[(&str, TokenKind)] = &[
    ("kx-bg", Color),
    ("kx-bg-raised", Color),
    ("kx-bg-sunken", Color),
    ("kx-sidebar-solid", Color),
    ("kx-sidebar-tint", Color),
    ("kx-text", Color),
    ("kx-text-2", Color),
    ("kx-text-3", Color),
    ("kx-line", Color),
    ("kx-line-strong", Color),
    ("kx-fill", Color),
    ("kx-fill-2", Color),
    ("kx-field-bg", Color),
    ("kx-field-border", Color),
    ("kx-field-placeholder", Color),
    ("kx-field-focus", Color),
    ("kx-sidebar-selected", Color),
    ("kx-accent", Color),
    ("kx-accent-ink", Color),
    ("kx-on-accent", Color),
    ("kx-accent-soft", Color),
    ("kx-green", Color),
    ("kx-amber", Color),
    ("kx-red", Color),
    ("kx-indigo", Color),
    ("kx-magic", Color),
    ("kx-text-muted", Color),
    ("kx-accent-text", Color),
    ("kx-code-ink", Color),
    ("kx-syntax-keyword", Color),
    ("kx-syntax-string", Color),
    ("kx-syntax-number", Color),
    ("kx-syntax-comment", Color),
    ("kx-syntax-type", Color),
    ("kx-syntax-function", Color),
    ("kx-diff-add", Color),
    ("kx-diff-add-strong", Color),
    ("kx-diff-del", Color),
    ("kx-diff-del-strong", Color),
    ("kx-line-content", Color),
    ("kx-shadow-sm", Shadow),
    ("kx-shadow-card", Shadow),
    ("kx-shadow-lift", Shadow),
    ("kx-shadow-pop", Shadow),
    ("kx-cover-0", Color),
    ("kx-cover-1", Color),
    ("kx-cover-2", Color),
    ("kx-cover-3", Color),
    ("kx-cover-4", Color),
    ("kx-cover-5", Color),
    ("kx-cover-ink", Color),
    ("kx-map-topic", Color),
    ("kx-map-field", Color),
    ("kx-map-person", Color),
    ("kx-map-venue", Color),
    ("kx-map-tag", Color),
    ("kx-map-collection", Color),
    ("kx-map-source", Color),
    ("kx-series-0", Color),
    ("kx-series-1", Color),
    ("kx-series-2", Color),
    ("kx-series-3", Color),
    ("kx-series-4", Color),
    ("kx-series-5", Color),
    ("kx-tab-group-grey", Color),
    ("kx-tab-group-blue", Color),
    ("kx-tab-group-teal", Color),
    ("kx-tab-group-green", Color),
    ("kx-tab-group-yellow", Color),
    ("kx-tab-group-orange", Color),
    ("kx-tab-group-red", Color),
    ("kx-tab-group-pink", Color),
    ("kx-tab-group-purple", Color),
    ("kx-tab-group-ink", Color),
    ("kx-icon-tile-dark-glyph", Color),
    ("kx-icon-tile-light-glyph", Color),
    ("kx-title-ink", Color),
    ("kx-header-bg", Color),
    ("kx-sidebar-selected-ink", Color),
    ("kx-selection", Color),
    ("kx-selection-ink", Color),
    ("kx-selection-inactive", Color),
    ("kx-field-border-hover", Color),
    ("kx-search-bg", Color),
    ("kx-search-border", Color),
    ("kx-disabled-bg", Color),
    ("kx-disabled-text", Color),
    ("kx-disabled-border", Color),
    ("kx-match-bg", Color),
    ("kx-red-text", Color),
    ("kx-amber-text", Color),
    ("kx-green-text", Color),
    ("kx-capsule-green", Color),
    ("kx-capsule-amber", Color),
    ("kx-capsule-red", Color),
    ("kx-capsule-grey", Color),
    ("kx-capsule-ink", Color),
    ("kx-capsule-solid-ink", Color),
    ("kx-kind-article", Color),
    ("kx-kind-pdf", Color),
    ("kx-kind-web", Color),
    ("kx-kind-book", Color),
    ("kx-kind-chapter", Color),
    ("kx-kind-thesis", Color),
    ("kx-kind-preprint", Color),
    ("kx-kind-dataset", Color),
    ("kx-kind-video", Color),
    ("kx-kind-note", Color),
    ("kx-kind-report", Color),
    ("kx-kind-ink", Color),
    ("kx-space-0_5", Length),
    ("kx-space-1", Length),
    ("kx-space-1_5", Length),
    ("kx-space-2", Length),
    ("kx-space-3", Length),
    ("kx-space-4", Length),
    ("kx-space-5", Length),
    ("kx-space-6", Length),
    ("kx-space-8", Length),
    ("kx-space-10", Length),
    ("kx-space-12", Length),
    ("kx-radius-hair", Length),
    ("kx-radius-xs", Length),
    ("kx-radius-sm", Length),
    ("kx-radius-md", Length),
    ("kx-radius-lg", Length),
    ("kx-radius-xl", Length),
    ("kx-radius-pill", Length),
];

/// Metric tokens only a theme's mode may set (`modes[].light`/`dark`): type sizes, control,
/// row and header heights, gutters, badge size and title weights. The person's density
/// applies on top of a mode's heights (see [`density_tokens`]).
pub const MODE_TOKENS: &[(&str, TokenKind)] = &[
    ("kx-font-size-mini", Length),
    ("kx-font-size-caption", Length),
    ("kx-font-size-small", Length),
    ("kx-font-size-body", Length),
    ("kx-font-size-title3", Length),
    ("kx-font-size-title2", Length),
    ("kx-font-size-title1", Length),
    ("kx-font-size-large", Length),
    ("kx-control-h-sm", Length),
    ("kx-control-h", Length),
    ("kx-control-h-lg", Length),
    ("kx-row-h-compact", Length),
    ("kx-row-h", Length),
    ("kx-row-h-double", Length),
    ("kx-row-h-library", Length),
    ("kx-row-h-table", Length),
    ("kx-row-h-table-head", Length),
    ("kx-sidebar-row-h", Length),
    ("kx-header-h", Length),
    ("kx-gutter", Length),
    ("kx-gutter-list", Length),
    ("kx-toolbar-gap", Length),
    ("kx-badge-w", Length),
    ("kx-badge-h", Length),
    ("kx-badge-glyph", Length),
    ("kx-weight-title", Weight),
    ("kx-weight-view", Weight),
];

/// Tokens of `native.css` no theme sets, each for a reason.
pub const FIXED_TOKENS: &[(&str, &str)] = &[
    ("kx-font", "set with `fonts` (role ui)"),
    ("kx-font-display", "set with `fonts` (role display)"),
    ("kx-font-serif", "set with `fonts` (role serif)"),
    ("kx-font-mono", "set with `fonts` (role mono)"),
    ("kx-show-backdrop", "a slide show's blank screen is the presenter's, not the app's"),
    ("kx-show-blank-white", "a slide show's blank screen is the presenter's, not the app's"),
    ("kx-show-laser", "the presenter's pointer keeps its colour on every deck"),
    ("kx-show-laser-glow", "the presenter's pointer keeps its colour on every deck"),
    ("kx-video-backdrop", "a video's letterbox stays black, as players show it, in every theme"),
    ("kx-video-badge", "a video's duration badge sits on the picture, as players show it"),
    ("kx-video-badge-text", "a video's duration badge sits on the picture, as players show it"),
    ("kx-ease", "motion is not part of a theme"),
    ("kx-spring", "motion is not part of a theme"),
    ("kx-duration-fast", "motion is not part of a theme"),
    ("kx-duration", "motion is not part of a theme"),
    ("kx-duration-slow", "motion is not part of a theme"),
    ("kx-weight-regular", "type weights follow the macOS text styles"),
    ("kx-weight-medium", "type weights follow the macOS text styles"),
    ("kx-weight-semibold", "type weights follow the macOS text styles"),
    ("kx-weight-bold", "type weights follow the macOS text styles"),
    ("kx-icon-sm", "icon sizes are fixed by the icon set"),
    ("kx-icon", "icon sizes are fixed by the icon set"),
    ("kx-icon-lg", "icon sizes are fixed by the icon set"),
    ("kx-focus-width", "the focus ring is an accessibility guarantee"),
    ("kx-focus-offset", "the focus ring is an accessibility guarantee"),
    ("annotation-orange", "a highlight colour is document data: it keeps its colour in every theme"),
    ("annotation-green", "a highlight colour is document data: it keeps its colour in every theme"),
    ("annotation-blue", "a highlight colour is document data: it keeps its colour in every theme"),
    ("annotation-pink", "a highlight colour is document data: it keeps its colour in every theme"),
    ("annotation-purple", "a highlight colour is document data: it keeps its colour in every theme"),
];

/// Named component slots a theme may restyle, and the shell surfaces that read them.
pub const THEME_SLOTS: &[&str] = crate::ui::THEME_SLOTS;

/// The kind of a themable token, or `None` for a fixed or unknown one.
pub fn token_kind(name: &str) -> Option<TokenKind> {
    THEME_TOKENS.iter().find(|(n, _)| *n == name).map(|(_, k)| *k)
}

/// Checks one `tokens` entry. The error says why, in words a theme author can act on.
pub fn check_token(name: &str, value: &str) -> Result<(), String> {
    if name.starts_with("kx-font") && !name.starts_with("kx-font-size") {
        return Err("fonts are set with `fonts`, not tokens".into());
    }
    let kind = match token_kind(name) {
        Some(kind) => kind,
        None if mode_token_kind(name).is_some() => {
            return Err(format!("{name} is set by a theme's modes, not its tokens"));
        }
        None => {
            return Err(match FIXED_TOKENS.iter().find(|(n, _)| *n == name) {
                Some((_, why)) => format!("{name} is not themable: {why}"),
                None if crate::ui::valid_token_name(name) => {
                    format!("{name} is not one of Key's tokens")
                }
                None => format!("{name} is not a kx-* token name"),
            });
        }
    };
    if value.starts_with("kx-") {
        return Err("a token takes a plain value; only slots refer to tokens".into());
    }
    check_value(kind, value)
}

/// The kind of a metric token a mode may set.
pub fn mode_token_kind(name: &str) -> Option<TokenKind> {
    MODE_TOKENS.iter().find(|(n, _)| *n == name).map(|(_, k)| *k)
}

/// Checks one token of a mode: any themable token, or one of [`MODE_TOKENS`] (lengths up to
/// 200px, weights 100 to 900).
pub fn check_mode_token(name: &str, value: &str) -> Result<(), String> {
    match mode_token_kind(name) {
        Some(Length) => {
            check_value(Length, value)?;
            if length_px(value).is_some_and(|px| px <= 200.0) { Ok(()) } else { Err(format!("{value} is more than 200px")) }
        }
        Some(kind) => check_value(kind, value),
        None => check_token(name, value),
    }
}

/// Checks a plain value of `kind`. Never accepts CSS beyond the value itself.
pub fn check_value(kind: TokenKind, value: &str) -> Result<(), String> {
    plain(value)?;
    let ok = match kind {
        Color => parse_color(value).is_some() || color_function(value),
        Length => length_px(value).is_some_and(|px| (0.0..=999.0).contains(&px)),
        Shadow => shadow(value),
        Weight => value.parse::<u16>().is_ok_and(|w| (100..=900).contains(&w) && w % 100 == 0),
    };
    if ok {
        Ok(())
    } else {
        Err(match kind {
            Color => format!("{value} is not a colour (hex, rgb(), hsl(), oklch(), oklab())"),
            Length => format!("{value} is not a length in px between 0 and 999"),
            Shadow => format!("{value} is not `none` or up to four shadows of px lengths and a colour"),
            Weight => format!("{value} is not a font weight from 100 to 900 in steps of 100"),
        })
    }
}

/// Rejects anything that could leave a custom property's value: declarations, blocks,
/// at-rules, URLs, `var()`, `calc()`, strings, escapes and comments.
fn plain(value: &str) -> Result<(), String> {
    if value.is_empty() || value.len() > 160 {
        return Err("a value is 1 to 160 characters".into());
    }
    let lower = value.to_ascii_lowercase();
    for (needle, what) in [
        ("url(", "URLs"),
        ("var(", "var()"),
        ("calc(", "calc()"),
        ("env(", "env()"),
        ("attr(", "attr()"),
        ("image", "images"),
        ("expression", "expressions"),
    ] {
        if lower.contains(needle) {
            return Err(format!("{what} are not allowed in theme values; use a plain value"));
        }
    }
    if let Some(ch) = value
        .chars()
        .find(|ch| !(ch.is_ascii_alphanumeric() || " #.,%/()-".contains(*ch)))
    {
        return Err(format!("`{ch}` is not allowed in theme values; themes are never CSS"));
    }
    Ok(())
}

/// `rgb()`, `hsl()`, `oklch()`, `oklab()` with numbers, percentages, `deg`, `none`, `/`.
fn color_function(value: &str) -> bool {
    let Some(open) = value.find('(') else { return false };
    let name = &value[..open];
    if !["rgb", "rgba", "hsl", "hsla", "oklch", "oklab"].contains(&name) || !value.ends_with(')') {
        return false;
    }
    let inner = &value[open + 1..value.len() - 1];
    !inner.contains('(')
        && !inner.contains(')')
        && inner
            .split(|c: char| c == ' ' || c == ',' || c == '/')
            .filter(|p| !p.is_empty())
            .all(|p| {
                p == "none"
                    || p.trim_end_matches('%')
                        .trim_end_matches("deg")
                        .parse::<f64>()
                        .is_ok()
            })
}

fn length_px(value: &str) -> Option<f64> {
    if value == "0" {
        return Some(0.0);
    }
    value.strip_suffix("px")?.parse::<f64>().ok().filter(|n| n.is_finite())
}

/// Commas inside a colour function are not shadow separators.
fn split_top(value: &str) -> Vec<&str> {
    let (mut depth, mut start, mut parts) = (0i32, 0usize, Vec::new());
    for (i, ch) in value.char_indices() {
        match ch {
            '(' => depth += 1,
            ')' => depth -= 1,
            ',' if depth == 0 => {
                parts.push(&value[start..i]);
                start = i + 1;
            }
            _ => {}
        }
    }
    parts.push(&value[start..]);
    parts
}

fn shadow(value: &str) -> bool {
    if value == "none" {
        return true;
    }
    let layers = split_top(value);
    layers.len() <= 4
        && layers.iter().all(|layer| {
            let layer = layer.trim();
            // The colour comes last; a colour function may contain spaces.
            let Some(start) = ["rgb", "hsl", "oklch", "oklab", "#", "transparent"].iter().filter_map(|p| layer.find(p)).min() else {
                return false;
            };
            let (body, color) = (&layer[..start], layer[start..].trim());
            let mut lengths: Vec<&str> = body.split_whitespace().collect();
            if lengths.first() == Some(&"inset") {
                lengths.remove(0);
            }
            (2..=4).contains(&lengths.len())
                && lengths.iter().all(|l| length_px(l).is_some_and(|px| px.abs() <= 200.0))
                && (parse_color(color).is_some() || color_function(color))
        })
}

/// Checks one slot property's value: a token reference of the right kind or a plain value.
pub fn check_slot(slot: &str, property: SlotProperty, value: &str) -> Result<(), String> {
    if !THEME_SLOTS.contains(&slot) {
        return Err(format!("{slot} is not a component slot"));
    }
    let (want, what) = match property {
        SlotProperty::Background | SlotProperty::Foreground | SlotProperty::Secondary | SlotProperty::Border => (Color, "a colour"),
        SlotProperty::Radius => (Length, "a radius"),
        SlotProperty::Shadow => (Shadow, "a shadow"),
        SlotProperty::Material => {
            return if value == "solid" || value == "translucent" {
                Ok(())
            } else {
                Err(format!("{slot}.material is `solid` or `translucent`, not {value}"))
            };
        }
    };
    if value.starts_with("kx-") {
        return match token_kind(value) {
            Some(kind) if kind == want => Ok(()),
            Some(_) => Err(format!("{slot}.{}: {value} is not {what} token", property_name(property))),
            None => Err(format!("{slot}.{}: {value} is not a themable token", property_name(property))),
        };
    }
    check_value(want, value).map_err(|why| format!("{slot}.{}: {why}", property_name(property)))
}

pub fn property_name(property: SlotProperty) -> &'static str {
    match property {
        SlotProperty::Background => "background",
        SlotProperty::Foreground => "foreground",
        SlotProperty::Secondary => "secondary",
        SlotProperty::Border => "border",
        SlotProperty::Radius => "radius",
        SlotProperty::Shadow => "shadow",
        SlotProperty::Material => "material",
    }
}

/// The custom property a font role sets.
pub fn font_token(role: FontRole) -> &'static str {
    match role {
        FontRole::Ui => "kx-font",
        FontRole::Display => "kx-font-display",
        FontRole::Serif => "kx-font-serif",
        FontRole::Mono => "kx-font-mono",
    }
}

/// Key's own stacks (`native.css`), which follow a theme's family so a missing font falls back.
pub fn key_font_stack(role: FontRole) -> &'static str {
    match role {
        FontRole::Ui => "-apple-system, BlinkMacSystemFont, \"SF Pro Text\", \"Helvetica Neue\", system-ui, sans-serif",
        FontRole::Display => "-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"Helvetica Neue\", system-ui, sans-serif",
        FontRole::Serif => "\"New York\", \"Iowan Old Style\", Charter, Georgia, serif",
        FontRole::Mono => "ui-monospace, \"SF Mono\", Menlo, monospace",
    }
}

// ── Colour and contrast ────────────────────────────────────────────────────────────────

/// A colour in sRGB, 0..=1 channels and alpha.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rgba {
    pub r: f64,
    pub g: f64,
    pub b: f64,
    pub a: f64,
}

/// Parses hex, `rgb()`/`rgba()` and `hsl()`/`hsla()` and `transparent`. `oklch()` and
/// `oklab()` are valid theme values but are not measured (contrast checks need sRGB).
pub fn parse_color(value: &str) -> Option<Rgba> {
    let value = value.trim();
    if value == "transparent" {
        return Some(Rgba { r: 0.0, g: 0.0, b: 0.0, a: 0.0 });
    }
    if let Some(hex) = value.strip_prefix('#') {
        if !hex.chars().all(|c| c.is_ascii_hexdigit()) {
            return None;
        }
        let digits: Vec<u8> = match hex.len() {
            3 | 4 => hex.chars().map(|c| u8::from_str_radix(&format!("{c}{c}"), 16).ok()).collect::<Option<_>>()?,
            6 | 8 => (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(&hex[i..i + 2], 16).ok()).collect::<Option<_>>()?,
            _ => return None,
        };
        let a = digits.get(3).map(|a| *a as f64 / 255.0).unwrap_or(1.0);
        return Some(Rgba { r: digits[0] as f64 / 255.0, g: digits[1] as f64 / 255.0, b: digits[2] as f64 / 255.0, a });
    }
    let open = value.find('(')?;
    let name = &value[..open];
    let inner = value.strip_suffix(')')?.get(open + 1..)?;
    let parts: Vec<&str> = inner.split(|c: char| c == ' ' || c == ',' || c == '/').filter(|p| !p.is_empty()).collect();
    if parts.len() != 3 && parts.len() != 4 {
        return None;
    }
    let alpha = match parts.get(3) {
        Some(a) => match a.strip_suffix('%') {
            Some(p) => p.parse::<f64>().ok()? / 100.0,
            None => a.parse::<f64>().ok()?,
        },
        None => 1.0,
    };
    let channel = |p: &str| -> Option<f64> {
        match p.strip_suffix('%') {
            Some(v) => Some(v.parse::<f64>().ok()? / 100.0),
            None => Some(p.parse::<f64>().ok()? / 255.0),
        }
    };
    match name {
        "rgb" | "rgba" => Some(Rgba { r: channel(parts[0])?, g: channel(parts[1])?, b: channel(parts[2])?, a: alpha }),
        "hsl" | "hsla" => {
            let h = parts[0].trim_end_matches("deg").parse::<f64>().ok()?.rem_euclid(360.0) / 360.0;
            let s = parts[1].strip_suffix('%')?.parse::<f64>().ok()? / 100.0;
            let l = parts[2].strip_suffix('%')?.parse::<f64>().ok()? / 100.0;
            let q = if l < 0.5 { l * (1.0 + s) } else { l + s - l * s };
            let p = 2.0 * l - q;
            let hue = |mut t: f64| {
                t = t.rem_euclid(1.0);
                if t < 1.0 / 6.0 {
                    p + (q - p) * 6.0 * t
                } else if t < 0.5 {
                    q
                } else if t < 2.0 / 3.0 {
                    p + (q - p) * (2.0 / 3.0 - t) * 6.0
                } else {
                    p
                }
            };
            Some(Rgba { r: hue(h + 1.0 / 3.0), g: hue(h), b: hue(h - 1.0 / 3.0), a: alpha })
        }
        _ => None,
    }
    .map(|c| Rgba { r: c.r.clamp(0.0, 1.0), g: c.g.clamp(0.0, 1.0), b: c.b.clamp(0.0, 1.0), a: c.a.clamp(0.0, 1.0) })
}

impl Rgba {
    /// This colour drawn over an opaque one.
    pub fn over(self, below: Rgba) -> Rgba {
        let mix = |a: f64, b: f64| a * self.a + b * (1.0 - self.a);
        Rgba { r: mix(self.r, below.r), g: mix(self.g, below.g), b: mix(self.b, below.b), a: 1.0 }
    }
    pub fn luminance(self) -> f64 {
        let lin = |c: f64| if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) };
        0.2126 * lin(self.r) + 0.7152 * lin(self.g) + 0.0722 * lin(self.b)
    }
}

/// The WCAG 2 contrast ratio of a (possibly translucent) foreground over an opaque background.
pub fn contrast_ratio(foreground: Rgba, background: Rgba) -> f64 {
    let fg = foreground.over(background).luminance();
    let bg = background.luminance();
    let (hi, lo) = if fg > bg { (fg, bg) } else { (bg, fg) };
    (hi + 0.05) / (lo + 0.05)
}

/// Key's own values for the tokens a theme's previews and contrast checks read, so an unset
/// token measures as it will show. A test keeps them equal to `native.css`.
pub fn key_default(appearance: Appearance, token: &str) -> Option<&'static str> {
    let light = [
        ("kx-bg", "#ffffff"),
        ("kx-bg-raised", "#ffffff"),
        ("kx-bg-sunken", "#f5f5f7"),
        ("kx-sidebar-solid", "#ececee"),
        ("kx-header-bg", "#ffffff"),
        ("kx-text", "#1d1d1f"),
        ("kx-text-2", "#67676c"),
        ("kx-text-3", "#a1a1a6"),
        ("kx-text-muted", "#67676c"),
        ("kx-accent", "#177878"),
        ("kx-accent-ink", "#ffffff"),
        ("kx-accent-text", "#136a6a"),
        ("kx-code-ink", "#c42f25"),
        ("kx-line", "rgb(0 0 0 / 0.08)"),
        ("kx-line-content", "rgb(0 0 0 / 0.44)"),
        ("kx-field-bg", "#ffffff"),
        ("kx-field-border", "rgb(0 0 0 / 0.44)"),
        ("kx-field-placeholder", "#67676c"),
        ("kx-field-focus", "#177878"),
        ("kx-sidebar-selected", "rgb(0 0 0 / 0.09)"),
        ("kx-sidebar-selected-ink", "#1d1d1f"),
        ("kx-selection", "#177878"),
        ("kx-selection-ink", "#ffffff"),
        ("kx-red-text", "#c0342a"),
        ("kx-green-text", "#187b43"),
        ("kx-amber-text", "#9b5d00"),
    ];
    let dark = [
        ("kx-bg", "#1e1e20"),
        ("kx-bg-raised", "#2a2a2d"),
        ("kx-bg-sunken", "#19191b"),
        ("kx-sidebar-solid", "#262628"),
        ("kx-header-bg", "#1e1e20"),
        ("kx-text", "#f2f2f4"),
        ("kx-text-2", "#a1a1a8"),
        ("kx-text-3", "#67676d"),
        ("kx-text-muted", "#929299"),
        ("kx-accent", "#5cc4c0"),
        ("kx-accent-ink", "#111114"),
        ("kx-accent-text", "#7dd3cf"),
        ("kx-code-ink", "#ff6961"),
        ("kx-line", "rgb(255 255 255 / 0.08)"),
        ("kx-line-content", "rgb(255 255 255 / 0.35)"),
        ("kx-field-bg", "rgb(255 255 255 / 0.055)"),
        ("kx-field-border", "rgb(255 255 255 / 0.36)"),
        ("kx-field-placeholder", "#a1a1a8"),
        ("kx-field-focus", "#5cc4c0"),
        ("kx-sidebar-selected", "rgb(255 255 255 / 0.11)"),
        ("kx-sidebar-selected-ink", "#f2f2f4"),
        ("kx-selection", "#3a7c7a"),
        ("kx-selection-ink", "#ffffff"),
        ("kx-red-text", "#ff6961"),
        ("kx-green-text", "#3bd17f"),
        ("kx-amber-text", "#ffb340"),
    ];
    let table: &[(&str, &str)] = if appearance == Appearance::Light { &light } else { &dark };
    table.iter().find(|(n, _)| *n == token).map(|(_, v)| *v)
}

/// A theme entry's value for a token, else Key's.
pub fn resolved(theme: &Theme, token: &str) -> Option<String> {
    theme.tokens.get(token).cloned().or_else(|| key_default(theme.appearance, token).map(str::to_string))
}

/// One measured pair.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContrastCheck {
    pub foreground: String,
    pub background: String,
    pub ratio: f64,
    pub minimum: f64,
}

/// Text tokens over the surfaces they are drawn on, with the WCAG AA minimum each must meet
/// (4.5:1 for text, 3:1 for lines that carry content). `kx-text-3` is Key's disabled and
/// placeholder colour, measured only when `strict` (a high-contrast theme holds it to AA too).
pub fn contrast_checks(theme: &Theme, strict: bool) -> Vec<ContrastCheck> {
    let surfaces = ["kx-bg", "kx-bg-raised", "kx-bg-sunken", "kx-sidebar-solid"];
    let mut text = vec!["kx-text", "kx-text-2", "kx-text-muted", "kx-accent-text"];
    if strict {
        text.extend(["kx-text-3", "kx-code-ink"]);
    }
    let mut pairs: Vec<(&str, &str, f64)> = Vec::new();
    for fg in &text {
        for bg in &surfaces {
            pairs.push((fg, bg, 4.5));
        }
    }
    pairs.push(("kx-accent-ink", "kx-accent", 4.5));
    // The toolbar band, the source list's selection, status text, and the accent as the focus
    // ring and primary fill (3:1 against what it is drawn on, WCAG 1.4.11).
    pairs.push(("kx-text", "kx-header-bg", 4.5));
    pairs.push(("kx-text-2", "kx-header-bg", 4.5));
    pairs.push(("kx-sidebar-selected-ink", "kx-sidebar-selected", 4.5));
    pairs.push(("kx-selection-ink", "kx-selection", 4.5));
    for fg in ["kx-red-text", "kx-green-text", "kx-amber-text"] {
        for bg in ["kx-bg", "kx-bg-raised"] {
            pairs.push((fg, bg, 4.5));
        }
    }
    for bg in &surfaces {
        pairs.push(("kx-accent", bg, 3.0));
    }
    // Text fields: the placeholder reads as text (4.5:1 on the field), and the field's edge
    // and its focused edge are visible on every surface it sits on (3:1, WCAG 1.4.11).
    pairs.push(("kx-field-placeholder", "kx-field-bg", 4.5));
    for bg in &surfaces {
        pairs.push(("kx-field-border", bg, 3.0));
        pairs.push(("kx-field-focus", bg, 3.0));
    }
    if strict {
        for bg in &surfaces {
            pairs.push(("kx-line-content", bg, 3.0));
        }
    }
    pairs
        .into_iter()
        .filter_map(|(fg, bg, minimum)| {
            let f = parse_color(&resolved(theme, fg)?)?;
            let b = parse_color(&resolved(theme, bg)?)?;
            // A translucent surface is measured over what it is drawn on: the source list's
            // selection over the sidebar, everything else over the window's background.
            let under = if bg == "kx-sidebar-selected" { "kx-sidebar-solid" } else { "kx-bg" };
            let base = parse_color(&resolved(theme, under)?)?;
            let b = if b.a < 1.0 { b.over(base) } else { b };
            Some(ContrastCheck { foreground: fg.into(), background: bg.into(), ratio: (contrast_ratio(f, b) * 100.0).round() / 100.0, minimum })
        })
        .collect()
}

// ── Modes ──────────────────────────────────────────────────────────────────────────────

/// The id of the mode a theme without modes has, and of Key's own default mode.
pub const DEFAULT_MODE: &str = "default";

/// Rows and controls: the person's choice in Settings › Appearance, applied on top of the
/// theme's mode.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, serde::Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum Density {
    Compact,
    #[default]
    Regular,
    Comfortable,
}

/// The modes of a theme pair: the ones its entries declare (on one entry), or `default`.
pub fn modes_of(pair: &[&Theme]) -> Vec<ThemeMode> {
    let declared: Vec<ThemeMode> = pair.iter().flat_map(|t| t.modes.iter().cloned()).collect();
    if declared.is_empty() { vec![plain_mode()] } else { declared }
}

fn plain_mode() -> ThemeMode {
    ThemeMode { id: DEFAULT_MODE.into(), name: "Default".into(), description: String::new(), light: BTreeMap::new(), dark: BTreeMap::new(), flags: ModeFlags::default(), layout: None }
}

/// The mode with `id`, else the theme's default (its first): a mode that disappeared falls
/// back rather than failing.
pub fn pick_mode<'a>(modes: &'a [ThemeMode], id: Option<&str>) -> &'a ThemeMode {
    id.and_then(|id| modes.iter().find(|m| m.id == id)).unwrap_or(&modes[0])
}

/// A mode's own tokens for one appearance: that appearance's map plus metric tokens from
/// the other map (metrics do not change with the appearance).
pub fn mode_tokens(mode: &ThemeMode, appearance: Appearance) -> BTreeMap<String, String> {
    let (own, other) = if appearance == Appearance::Light { (&mode.light, &mode.dark) } else { (&mode.dark, &mode.light) };
    let mut out: BTreeMap<String, String> = other.iter().filter(|(k, _)| mode_token_kind(k).is_some()).map(|(k, v)| (k.clone(), v.clone())).collect();
    out.extend(own.iter().map(|(k, v)| (k.clone(), v.clone())));
    out
}

/// A theme entry with a mode applied, for previews and contrast checks.
pub fn with_mode(entry: &Theme, mode: &ThemeMode) -> Theme {
    let mut out = entry.clone();
    out.tokens.extend(mode_tokens(mode, entry.appearance));
    out
}

/// Key's own heights that density moves: (token, Key's value, compact step, comfortable step,
/// floor). The same steps as theme.css's density rules, so both paths agree.
const DENSITY_STEPS: &[(&str, f64, f64, f64, f64)] = &[
    ("kx-control-h-sm", 22.0, -2.0, 0.0, 16.0),
    ("kx-control-h", 28.0, -4.0, 0.0, 20.0),
    ("kx-control-h-lg", 32.0, -4.0, 2.0, 22.0),
    ("kx-row-h-compact", 24.0, -2.0, 4.0, 18.0),
    ("kx-row-h", 28.0, -4.0, 4.0, 20.0),
    ("kx-row-h-double", 44.0, -4.0, 8.0, 32.0),
    ("kx-row-h-library", 56.0, -8.0, 8.0, 32.0),
    ("kx-row-h-table", 34.0, -4.0, 4.0, 20.0),
    ("kx-row-h-table-head", 30.0, -2.0, 2.0, 20.0),
    ("kx-sidebar-row-h", 28.0, -4.0, 4.0, 20.0),
    ("kx-header-h", 44.0, -4.0, 4.0, 30.0),
    ("kx-gutter-list", 20.0, -4.0, 4.0, 8.0),
];

/// The heights a mode and a density give, as declarations: each height the mode sets, moved
/// by the density, and each Key height the density alone moves.
pub fn density_tokens(mode: &ThemeMode, density: Density) -> BTreeMap<String, String> {
    let set = mode_tokens(mode, Appearance::Light);
    let mut out = BTreeMap::new();
    for (token, key, compact, comfortable, floor) in DENSITY_STEPS {
        let own = set.get(*token).and_then(|v| length_px(v));
        let step = match density {
            Density::Compact => *compact,
            Density::Regular => 0.0,
            Density::Comfortable => *comfortable,
        };
        let px = (own.unwrap_or(*key) + step).max(*floor);
        if own.is_some() || px != *key {
            out.insert(token.to_string(), format!("{px}px"));
        }
    }
    out
}

/// The four theme blocks (light, system light, dark, system dark) for two declaration maps;
/// the only shape the shell accepts (apply-theme.ts `safeThemeCss`).
pub fn blocks_css(light: &BTreeMap<String, String>, dark: &BTreeMap<String, String>) -> String {
    let decls = |m: &BTreeMap<String, String>| -> String { m.iter().map(|(k, v)| format!("  --{k}: {v};\n")).collect() };
    let (l, d) = (decls(light), decls(dark));
    let mut css = String::new();
    if !l.is_empty() {
        css += &format!(":root:root[data-theme=\"light\"] {{\n{l}}}\n@media (prefers-color-scheme: light) {{\n:root:root:not([data-theme=\"dark\"]) {{\n{l}}}\n}}\n");
    }
    if !d.is_empty() {
        css += &format!(":root:root[data-theme=\"dark\"] {{\n{d}}}\n@media (prefers-color-scheme: dark) {{\n:root:root:not([data-theme=\"light\"]) {{\n{d}}}\n}}\n");
    }
    css
}

/// A mode as the shell applies it: its tokens per appearance plus the density's heights.
pub fn mode_css(mode: &ThemeMode, density: Density, extra_light: &BTreeMap<String, String>, extra_dark: &BTreeMap<String, String>) -> String {
    let heights = density_tokens(mode, density);
    let block = |appearance: Appearance, extra: &BTreeMap<String, String>| {
        let mut m = mode_tokens(mode, appearance);
        m.extend(heights.clone());
        m.extend(extra.clone());
        m
    };
    blocks_css(&block(Appearance::Light, extra_light), &block(Appearance::Dark, extra_dark))
}

/// The contrast checks of a theme entry with a mode applied.
pub fn mode_contrast_checks(entry: &Theme, mode: &ThemeMode, strict: bool) -> Vec<ContrastCheck> {
    contrast_checks(&with_mode(entry, mode), strict)
}

/// A mode as Settings shows it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompiledMode {
    pub id: String,
    pub name: String,
    pub description: String,
    pub flags: ModeFlags,
    /// The layout the mode suggests, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub layout: Option<String>,
    pub preview: BTreeMap<String, Swatch>,
}

fn swatch(entry: &Theme) -> Swatch {
    let get = |token: &str| resolved(entry, token).unwrap_or_default();
    let sidebar = entry
        .slots
        .get("sidebar")
        .and_then(|s| s.get(&SlotProperty::Background))
        .map(|v| if v.starts_with("kx-") { get(v) } else { v.clone() })
        .unwrap_or_else(|| get("kx-sidebar-solid"));
    Swatch { window: get("kx-bg"), sidebar, raised: get("kx-bg-raised"), text: get("kx-text"), secondary: get("kx-text-2"), accent: get("kx-accent"), line: get("kx-line") }
}

fn empty_entry(title: &str, appearance: Appearance) -> Theme {
    Theme { id: String::new(), title: title.into(), appearance, tokens: BTreeMap::new(), slots: BTreeMap::new(), fonts: Vec::new(), modes: Vec::new(), layouts: Vec::new() }
}

/// Previews of every mode of a pair, light and dark.
pub fn compile_modes(title: &str, pair: &[&Theme]) -> Vec<CompiledMode> {
    preview_modes(title, pair, modes_of(pair))
}

/// Previews of `modes` over a pair (Key's own modes over its empty entries).
pub fn preview_modes(title: &str, pair: &[&Theme], modes: Vec<ThemeMode>) -> Vec<CompiledMode> {
    modes
        .into_iter()
        .map(|mode| {
            let mut preview = BTreeMap::new();
            for appearance in [Appearance::Light, Appearance::Dark] {
                let entry = pair.iter().find(|t| t.appearance == appearance).map(|t| (*t).clone()).unwrap_or_else(|| empty_entry(title, appearance));
                preview.insert(if appearance == Appearance::Light { "light".into() } else { "dark".into() }, swatch(&with_mode(&entry, &mode)));
            }
            CompiledMode { id: mode.id, name: mode.name, description: mode.description, flags: mode.flags, layout: mode.layout, preview }
        })
        .collect()
}

/// What is wrong with an entry's modes, as (path under the entry, message): ids, names,
/// tokens (the same rules as a theme's, plus [`MODE_TOKENS`]), one declaration per theme,
/// and WCAG AA per mode and appearance: a mode may not break a pair the theme itself holds.
pub fn mode_issues(entry: &Theme, all: &[Theme]) -> Vec<(String, String)> {
    let mut out = Vec::new();
    if entry.modes.is_empty() {
        return out;
    }
    let pair: Vec<&Theme> = all.iter().filter(|t| slug(&t.title) == slug(&entry.title)).collect();
    if pair.iter().any(|t| !std::ptr::eq(*t, entry) && !t.modes.is_empty()) {
        out.push(("modes".into(), "declare a theme's modes on one of its entries".into()));
    }
    if entry.modes.len() > 8 {
        out.push(("modes".into(), "a theme has at most 8 modes".into()));
    }
    let mut ids = std::collections::BTreeSet::new();
    for (i, mode) in entry.modes.iter().enumerate() {
        let path = format!("modes[{i}]");
        if mode.id.is_empty() || mode.id.len() > 32 || !mode.id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
            out.push((path.clone(), "a mode id is 1 to 32 characters of a-z, 0-9 and -".into()));
        }
        if !ids.insert(mode.id.as_str()) {
            out.push((path.clone(), format!("mode id {} is used twice", mode.id)));
        }
        if mode.name.trim().is_empty() || mode.name.chars().count() > 24 {
            out.push((path.clone(), "a mode's name is 1 to 24 characters".into()));
        }
        if mode.description.chars().count() > 120 {
            out.push((path.clone(), "a mode's description is at most 120 characters".into()));
        }
        for (side, map) in [("light", &mode.light), ("dark", &mode.dark)] {
            for (token, value) in map {
                if let Err(why) = check_mode_token(token, value) {
                    out.push((format!("{path}.{side}.{token}"), format!("mode tokens are kx-* names with plain values, never CSS: {why}")));
                }
            }
        }
        for t in &pair {
            let base: Vec<ContrastCheck> = contrast_checks(t, false);
            for check in mode_contrast_checks(t, mode, false) {
                let held = base.iter().any(|b| b.foreground == check.foreground && b.background == check.background && b.ratio >= b.minimum);
                if check.ratio < check.minimum && held {
                    out.push((path.clone(), format!("{} on {} is {}:1 in {:?}, below WCAG AA ({}:1)", check.foreground, check.background, check.ratio, t.appearance, check.minimum)));
                }
            }
        }
    }
    out
}

/// What is wrong with an entry's layouts and its modes' suggested layouts, as (path, message):
/// one declaration per theme, the preset rules (`layout::preset_issues`), and a suggestion that
/// names neither one of the theme's layouts nor one of Key's.
pub fn layout_issues(entry: &Theme, all: &[Theme]) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let pair: Vec<&Theme> = all.iter().filter(|t| slug(&t.title) == slug(&entry.title)).collect();
    if !entry.layouts.is_empty() {
        if pair.iter().any(|t| !std::ptr::eq(*t, entry) && !t.layouts.is_empty()) {
            out.push(("layouts".into(), "declare a theme's layouts on one of its entries".into()));
        }
        out.extend(crate::layout::preset_issues(&entry.layouts, "layouts"));
        let key = crate::layout::key_presets();
        if let Some(clash) = entry.layouts.iter().find(|l| key.iter().any(|k| k.id == l.id)) {
            out.push(("layouts".into(), format!("layout id {} is one of Key's own; name it differently", clash.id)));
        }
    }
    let own: Vec<&str> = pair.iter().flat_map(|t| t.layouts.iter().map(|l| l.id.as_str())).collect();
    let key = crate::layout::key_presets();
    for (i, mode) in entry.modes.iter().enumerate() {
        if let Some(id) = &mode.layout {
            if !own.contains(&id.as_str()) && !key.iter().any(|k| &k.id == id) {
                out.push((format!("modes[{i}].layout"), format!("{id} is not one of this theme's layouts or Key's ({})", key.iter().map(|k| k.id.as_str()).collect::<Vec<_>>().join(", "))));
            }
        }
    }
    out
}

// ── Key's own theme: its modes and accents ─────────────────────────────────────────────

/// Key's own modes (`key-modes.json`): Default (direction F) and Dense (direction E),
/// checked by the same contract as a plugin's.
pub fn key_modes() -> Vec<ThemeMode> {
    serde_json::from_str(include_str!("key-modes.json")).expect("key-modes.json is a list of modes")
}

/// Key's own theme as two entries with no tokens (every value is Key's own), for previews and
/// contrast checks of its modes.
pub fn key_entries() -> [Theme; 2] {
    [empty_entry("Key", Appearance::Light), empty_entry("Key", Appearance::Dark)]
}

/// One accent choice for Key's own theme.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Accent {
    pub id: &'static str,
    pub name: &'static str,
    /// Light: the accent, its text colour, the label on it.
    pub light: (&'static str, &'static str, &'static str),
    /// Dark: the accent, its text colour, the label on it.
    pub dark: (&'static str, &'static str, &'static str),
}

/// The accents Key's own theme offers. Key teal is the default (native.css); each text
/// colour holds 4.5:1 and each fill 3:1 on every surface of every Key mode (tests/themes.rs).
pub const KEY_ACCENTS: &[Accent] = &[
    Accent { id: "teal", name: "Key teal", light: ("#177878", "#136a6a", "#ffffff"), dark: ("#5cc4c0", "#7dd3cf", "#111114") },
    Accent { id: "green", name: "Leaf green", light: ("#3e7d2c", "#356b25", "#ffffff"), dark: ("#7fb85a", "#93c96e", "#111114") },
    Accent { id: "blue", name: "Blue", light: ("#0a6cff", "#0a5fd6", "#ffffff"), dark: ("#3d8bff", "#6aa5ff", "#0b1426") },
    Accent { id: "indigo", name: "Indigo", light: ("#5452d6", "#4b49c8", "#ffffff"), dark: ("#8e8cf5", "#a3a1f7", "#111114") },
    Accent { id: "orange", name: "Orange", light: ("#b85c00", "#994c00", "#ffffff"), dark: ("#ff9f43", "#ffab5c", "#111114") },
    Accent { id: "pink", name: "Pink", light: ("#c2306b", "#b02a60", "#ffffff"), dark: ("#ff7ab0", "#ff8dbb", "#111114") },
    Accent { id: "graphite", name: "Graphite", light: ("#5f5f66", "#55555c", "#ffffff"), dark: ("#9a9aa2", "#a9a9b0", "#111114") },
];

pub const DEFAULT_ACCENT: &str = "teal";

pub fn accent(id: &str) -> Option<&'static Accent> {
    KEY_ACCENTS.iter().find(|a| a.id == id)
}

/// The accent deepened until white holds 4.6:1 on it: the focused selection in dark, where a
/// light accent band would read as a button.
fn deepen(hex: &str) -> String {
    let mut c = parse_color(hex).unwrap_or(Rgba { r: 0.0, g: 0.0, b: 0.0, a: 1.0 });
    let white = Rgba { r: 1.0, g: 1.0, b: 1.0, a: 1.0 };
    for _ in 0..60 {
        if contrast_ratio(white, c) >= 4.6 {
            break;
        }
        c = Rgba { r: c.r * 0.97, g: c.g * 0.97, b: c.b * 0.97, a: 1.0 };
    }
    format!("#{:02x}{:02x}{:02x}", (c.r * 255.0).round() as u8, (c.g * 255.0).round() as u8, (c.b * 255.0).round() as u8)
}

fn alpha(hex: &str, a: f64) -> String {
    let c = parse_color(hex).unwrap_or(Rgba { r: 0.0, g: 0.0, b: 0.0, a: 1.0 });
    format!("rgb({} {} {} / {a})", (c.r * 255.0).round(), (c.g * 255.0).round(), (c.b * 255.0).round())
}

/// The tokens an accent sets in one appearance. With a mode that fills the source list's
/// selection, that selection follows the accent too.
pub fn accent_tokens(accent: &Accent, appearance: Appearance, flags: ModeFlags) -> BTreeMap<String, String> {
    let dark = appearance == Appearance::Dark;
    let (fill, text, ink) = if dark { accent.dark } else { accent.light };
    let on_accent = if ink == "#ffffff" { "rgb(255 255 255 / 0.2)" } else { "rgb(0 0 0 / 0.14)" };
    let mut out: BTreeMap<String, String> = [
        ("kx-accent", fill.to_string()),
        ("kx-accent-text", text.to_string()),
        ("kx-accent-ink", ink.to_string()),
        ("kx-on-accent", on_accent.to_string()),
        ("kx-accent-soft", alpha(fill, if dark { 0.2 } else { 0.11 })),
        ("kx-selection-inactive", alpha(fill, if dark { 0.22 } else { 0.13 })),
        ("kx-field-focus", fill.to_string()),
        ("kx-selection", if dark { deepen(fill) } else { fill.to_string() }),
        ("kx-selection-ink", if dark { "#ffffff".to_string() } else { ink.to_string() }),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_string(), v))
    .collect();
    if flags.filled_selection {
        out.insert("kx-sidebar-selected".into(), fill.into());
        out.insert("kx-sidebar-selected-ink".into(), ink.into());
    }
    out
}

// ── Compiling a theme pair ─────────────────────────────────────────────────────────────

/// A font face the shell loads with `FontFace` from the package (never a remote URL).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompiledFont {
    pub family: String,
    pub role: FontRole,
    /// Package-relative; the kernel resolves it inside the package.
    pub path: String,
    pub weight: u16,
    pub italic: bool,
    pub appearance: Appearance,
}

/// The colours a theme picker draws a preview from (resolved, plain values).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Swatch {
    pub window: String,
    pub sidebar: String,
    pub raised: String,
    pub text: String,
    pub secondary: String,
    pub accent: String,
    pub line: String,
}

/// One theme as the shell applies it: a light/dark pair under one title.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompiledTheme {
    /// `<pluginId>/<slug of the title>`.
    pub id: String,
    pub plugin: String,
    pub title: String,
    pub appearances: Vec<Appearance>,
    /// Custom properties only: `--kx-*` tokens, `--kx-slot-*` slot variables and the font
    /// roles, in the light and dark blocks (and their `prefers-color-scheme` twins).
    pub css: String,
    /// The slot properties this theme sets (`sidebar.background`), for the shell's guards.
    pub slots: Vec<String>,
    pub fonts: Vec<CompiledFont>,
    pub preview: BTreeMap<String, Swatch>,
    /// Families the theme names without files: used when installed on this Mac.
    pub system_fonts: Vec<String>,
    /// Colour tokens per appearance (`light`, `dark`), for surfaces outside Key's windows that
    /// take colours only (the browser add-on's panel).
    pub colors: BTreeMap<String, BTreeMap<String, String>>,
    /// The theme's modes with previews; the first is the default.
    pub modes: Vec<CompiledMode>,
    /// Shell layouts the theme offers beside Key's own.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub layouts: Vec<crate::layout::LayoutPreset>,
}

/// `Paper Light` → `paper-light`.
pub fn slug(title: &str) -> String {
    let mut out = String::new();
    for ch in title.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    out.trim_end_matches('-').to_string()
}

/// The custom property of a slot property: `sidebar.row.selected` + `background` →
/// `--kx-slot-sidebar-row-selected-background`.
pub fn slot_variable(slot: &str, property: SlotProperty) -> String {
    // `tabBar` → `tabbar`, `statusBar` → `statusbar`.
    let slot: String = slot.chars().map(|c| if c == '.' { '-' } else { c.to_ascii_lowercase() }).collect();
    format!("--kx-slot-{slot}-{}", property_name(property))
}

fn slot_value(value: &str) -> String {
    if value.starts_with("kx-") { format!("var(--{value})") } else { value.to_string() }
}

/// Compiles a plugin's themes (already validated) into one entry per title.
pub fn compile(plugin: &str, themes: &[Theme]) -> Vec<CompiledTheme> {
    let mut titles: Vec<&str> = Vec::new();
    for t in themes {
        if !titles.contains(&t.title.as_str()) {
            titles.push(&t.title);
        }
    }
    titles
        .into_iter()
        .map(|title| {
            let pair: Vec<&Theme> = themes.iter().filter(|t| t.title == title).collect();
            let light = pair.iter().find(|t| t.appearance == Appearance::Light).copied();
            let dark = pair.iter().find(|t| t.appearance == Appearance::Dark).copied();
            // Spacing and radii do not change with the appearance: one entry's value serves both.
            let scale = |own: Option<&Theme>, other: Option<&Theme>| -> BTreeMap<String, String> {
                let mut out = BTreeMap::new();
                for t in [other, own].into_iter().flatten() {
                    for (k, v) in &t.tokens {
                        if token_kind(k) == Some(Length) {
                            out.insert(k.clone(), v.clone());
                        }
                    }
                }
                out
            };
            let block = |entry: Option<&Theme>, other: Option<&Theme>| -> String {
                let mut decls: BTreeMap<String, String> = BTreeMap::new();
                if let Some(t) = entry {
                    for (k, v) in &t.tokens {
                        if token_kind(k).is_some_and(|kind| kind != Length) {
                            decls.insert(format!("--{k}"), v.clone());
                        }
                    }
                    for (slot, props) in &t.slots {
                        for (p, v) in props.iter().filter(|(p, _)| **p != SlotProperty::Material) {
                            decls.insert(slot_variable(slot, *p), slot_value(v));
                        }
                    }
                    for f in &t.fonts {
                        decls.insert(format!("--{}", font_token(f.role)), format!("\"{}\", {}", f.family, key_font_stack(f.role)));
                    }
                }
                for (k, v) in scale(entry, other) {
                    decls.insert(format!("--{k}"), v);
                }
                decls.iter().map(|(k, v)| format!("  {k}: {v};\n")).collect()
            };
            let (l, d) = (block(light, dark), block(dark, light));
            let mut css = String::new();
            if !l.is_empty() {
                css += &format!(":root:root[data-theme=\"light\"] {{\n{l}}}\n@media (prefers-color-scheme: light) {{\n:root:root:not([data-theme=\"dark\"]) {{\n{l}}}\n}}\n");
            }
            if !d.is_empty() {
                css += &format!(":root:root[data-theme=\"dark\"] {{\n{d}}}\n@media (prefers-color-scheme: dark) {{\n:root:root:not([data-theme=\"light\"]) {{\n{d}}}\n}}\n");
            }
            let mut slots: Vec<String> = pair
                .iter()
                .flat_map(|t| {
                    t.slots.iter().flat_map(|(s, props)| {
                        props.iter().map(move |(p, v)| match p {
                            // The shell switches on the material itself: `sidebar.material.solid`.
                            SlotProperty::Material => format!("{s}.material.{v}"),
                            _ => format!("{s}.{}", property_name(*p)),
                        })
                    })
                })
                .collect();
            slots.sort();
            slots.dedup();
            let mut fonts = Vec::new();
            let mut system_fonts = Vec::new();
            for t in &pair {
                for f in &t.fonts {
                    if f.files.is_empty() && !system_fonts.contains(&f.family) {
                        system_fonts.push(f.family.clone());
                    }
                    for file in &f.files {
                        fonts.push(CompiledFont { family: f.family.clone(), role: f.role, path: file.path.clone(), weight: file.weight, italic: file.italic, appearance: t.appearance });
                    }
                }
            }
            let mut preview = BTreeMap::new();
            for appearance in [Appearance::Light, Appearance::Dark] {
                let entry = pair.iter().find(|t| t.appearance == appearance).map(|t| (*t).clone()).unwrap_or_else(|| empty_entry(title, appearance));
                preview.insert(if appearance == Appearance::Light { "light".into() } else { "dark".into() }, swatch(&entry));
            }
            let colors = pair
                .iter()
                .map(|t| {
                    let key = if t.appearance == Appearance::Light { "light" } else { "dark" };
                    (key.to_string(), t.tokens.iter().filter(|(k, _)| token_kind(k) == Some(Color)).map(|(k, v)| (k.clone(), v.clone())).collect())
                })
                .collect();
            CompiledTheme {
                modes: compile_modes(title, &pair),
                layouts: pair.iter().flat_map(|t| t.layouts.iter().cloned()).collect(),
                colors,
                id: format!("{plugin}/{}", slug(title)),
                plugin: plugin.into(),
                title: title.into(),
                appearances: pair.iter().map(|t| t.appearance).collect(),
                css,
                slots,
                fonts,
                preview,
                system_fonts,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn values_are_typed_and_never_css() {
        for (kind, ok) in [
            (Color, "#fff"),
            (Color, "#f6f1e7"),
            (Color, "rgb(60 45 20 / 0.12)"),
            (Color, "rgba(31, 157, 85, 0.14)"),
            (Color, "hsl(30 40% 90%)"),
            (Color, "oklch(0.7 0.1 50)"),
            (Color, "transparent"),
            (Length, "6px"),
            (Length, "0"),
            (Shadow, "none"),
            (Shadow, "0 0.5px 1px rgb(0 0 0 / 0.08), 0 0 0 0.5px rgb(0 0 0 / 0.07)"),
            (Shadow, "0 12px 32px -6px rgb(0 0 0 / 0.2)"),
        ] {
            assert_eq!(check_value(kind, ok), Ok(()), "{ok}");
        }
        for (kind, bad) in [
            (Color, "red; } body { display: none"),
            (Color, "url(https://example.com/x.png)"),
            (Color, "var(--kx-bg)"),
            (Color, "calc(1px + 2px)"),
            (Color, "rgb(0 0 0) url(x)"),
            (Color, "6px"),
            (Color, "\"Georgia\""),
            (Color, "image-set(x)"),
            (Length, "#fff"),
            (Length, "2em"),
            (Length, "-4px"),
            (Shadow, "0 0 0 rgb(0 0 0), 0 0 0 rgb(0 0 0), 0 0 0 rgb(0 0 0), 0 0 0 rgb(0 0 0), 0 0 0 rgb(0 0 0)"),
            (Shadow, "0 0 blur rgb(0 0 0)"),
        ] {
            assert!(check_value(kind, bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn tokens_are_known_and_fonts_are_not_tokens() {
        assert_eq!(check_token("kx-bg", "#fff"), Ok(()));
        assert!(check_token("kx-font-serif", "Georgia").unwrap_err().contains("`fonts`"));
        assert!(check_token("kx-bg", "Georgia").unwrap_err().contains("not a colour"));
        assert!(check_token("kx-show-laser", "#fff").unwrap_err().contains("not themable"));
        assert!(check_token("kx-made-up", "#fff").unwrap_err().contains("not one of Key's tokens"));
        assert!(check_token("kx-bg", "kx-text").unwrap_err().contains("only slots refer"));
        assert!(check_token("kx-radius-md", "red").unwrap_err().contains("px"));
    }

    #[test]
    fn slots_are_typed() {
        assert_eq!(check_slot("sidebar", SlotProperty::Background, "kx-sidebar-tint"), Ok(()));
        assert_eq!(check_slot("button.primary", SlotProperty::Radius, "kx-radius-sm"), Ok(()));
        assert_eq!(check_slot("sidebar", SlotProperty::Material, "solid"), Ok(()));
        assert!(check_slot("sidebar", SlotProperty::Material, "glass").is_err());
        assert!(check_slot("sidebar", SlotProperty::Background, "kx-radius-sm").unwrap_err().contains("not a colour token"));
        assert!(check_slot("sidebar", SlotProperty::Radius, "#fff").is_err());
        assert!(check_slot(".sidebar", SlotProperty::Background, "#fff").is_err());
    }

    #[test]
    fn contrast_is_wcag() {
        let black = parse_color("#000").unwrap();
        let white = parse_color("#ffffff").unwrap();
        assert_eq!((contrast_ratio(black, white) * 10.0).round() / 10.0, 21.0);
        assert_eq!(contrast_ratio(white, white), 1.0);
        let grey = parse_color("hsl(0 0% 46.3%)").unwrap();
        assert!((contrast_ratio(grey, white) - 4.5).abs() < 0.1);
        let half = parse_color("rgb(0 0 0 / 0.5)").unwrap();
        assert!(contrast_ratio(half, white) > 3.0 && contrast_ratio(half, white) < 4.5);
    }

    #[test]
    fn slot_variables_are_flat_names() {
        assert_eq!(slot_variable("sidebar.row.selected", SlotProperty::Background), "--kx-slot-sidebar-row-selected-background");
        assert_eq!(slot_variable("tabBar", SlotProperty::Border), "--kx-slot-tabbar-border");
        assert_eq!(slug("High contrast"), "high-contrast");
    }
}
