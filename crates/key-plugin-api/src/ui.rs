//! The declared component kit (Raycast's model: plugins render a tree of the host's own
//! components; the host draws them natively). A sandboxed plugin never sends HTML or CSS: it
//! sends `Node` trees, and event handlers as `{"$handler": "<id>"}` props the shell calls back.
//! The same tree comes from the React reconciler in a JS worker and from WASM components.
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Node {
    pub component: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    pub props: Map<String, Value>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub children: Vec<Node>,
    /// Named slots, e.g. a `ListRow`'s `trailing`.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub slots: BTreeMap<String, Vec<Node>>,
}

pub struct ComponentSpec {
    pub name: &'static str,
    pub props: &'static [&'static str],
    pub slots: &'static [&'static str],
    /// Takes `children`.
    pub container: bool,
}

const fn c(
    name: &'static str,
    props: &'static [&'static str],
    slots: &'static [&'static str],
    container: bool,
) -> ComponentSpec {
    ComponentSpec {
        name,
        props,
        slots,
        container,
    }
}

/// Version 0.1 of the kit. Every entry maps to one shell component (design-system `List`,
/// `ListRow`, `SectionHeader`, `Toolbar`, `FieldRow`, …) so a plugin looks like Key.
pub const COMPONENTS: &[ComponentSpec] = &[
    c("Stack", &["direction", "gap", "align"], &[], true),
    c("Section", &["title", "footer"], &["accessory"], true),
    c("Form", &["onSubmit"], &[], true),
    c("FieldRow", &["label", "explanation"], &["control"], false),
    c("Toolbar", &[], &[], true),
    c("Divider", &[], &[], false),
    c(
        "Text",
        &["text", "style", "tone", "lines", "selectable"],
        &[],
        false,
    ),
    c("Markdown", &["source"], &[], false),
    c("Code", &["text", "language"], &[], false),
    c("Icon", &["name", "tone"], &[], false),
    c("Image", &["src", "alt", "width", "height"], &[], false),
    c("Badge", &["text", "tone"], &[], false),
    c(
        "Button",
        &["title", "icon", "variant", "disabled", "onPress", "action"],
        &[],
        false,
    ),
    c(
        "IconButton",
        &["icon", "label", "disabled", "onPress", "action"],
        &[],
        false,
    ),
    c(
        "TextField",
        &["value", "placeholder", "disabled", "onChange", "onSubmit"],
        &[],
        false,
    ),
    c(
        "SearchField",
        &["value", "placeholder", "onChange", "onSubmit"],
        &[],
        false,
    ),
    c(
        "TextArea",
        &["value", "placeholder", "rows", "onChange"],
        &[],
        false,
    ),
    c(
        "Checkbox",
        &["label", "checked", "disabled", "onChange"],
        &[],
        false,
    ),
    c("Switch", &["checked", "disabled", "onChange"], &[], false),
    c(
        "Select",
        &["value", "options", "disabled", "onChange"],
        &[],
        false,
    ),
    c("Segmented", &["value", "options", "onChange"], &[], false),
    c(
        "List",
        &["selection", "onSelect", "onOpen", "emptyTitle"],
        &[],
        true,
    ),
    c(
        "ListRow",
        &["title", "subtitle", "icon", "onPress"],
        &["trailing"],
        false,
    ),
    c("ItemRow", &["itemId", "onPress"], &["trailing"], false),
    c(
        "EmptyState",
        &["title", "message", "icon"],
        &["actions"],
        false,
    ),
    c("Progress", &["value", "label"], &[], false),
    c("Spinner", &["label"], &[], false),
];

/// Named component slots a theme may restyle.
pub const THEME_SLOTS: &[&str] = &[
    "window",
    "sidebar",
    "sidebar.row.selected",
    "tabBar",
    "tab.active",
    "toolbar",
    "list.row.selected",
    "inspector",
    "menu",
    "menu.item.highlighted",
    "sheet",
    "popover",
    "button.primary",
    "field",
    "badge",
    "statusBar",
    "reader.canvas",
    "reader.toolbar",
    "note.page",
    "palette",
];

impl Node {
    /// Checks components, props and slots against the kit. Handlers must be `$handler` refs.
    pub fn validate(&self) -> Result<(), String> {
        let spec = COMPONENTS
            .iter()
            .find(|s| s.name == self.component)
            .ok_or_else(|| format!("unknown component {}", self.component))?;
        for (prop, value) in &self.props {
            if !spec.props.contains(&prop.as_str()) {
                return Err(format!("{} has no prop {prop}", spec.name));
            }
            if prop.starts_with("on") && value.get("$handler").and_then(Value::as_str).is_none() {
                return Err(format!("{}.{prop} must be a $handler reference", spec.name));
            }
        }
        if !spec.container && !self.children.is_empty() {
            return Err(format!("{} takes no children", spec.name));
        }
        for (slot, nodes) in &self.slots {
            if !spec.slots.contains(&slot.as_str()) {
                return Err(format!("{} has no slot {slot}", spec.name));
            }
            nodes.iter().try_for_each(Node::validate)?;
        }
        self.children.iter().try_for_each(Node::validate)
    }
}

/// A theme value is a token reference or a plain value: a colour, a length, a number. Never
/// CSS: no `;`, braces, `url(`, `var(`, `@` or escapes.
pub fn valid_theme_value(value: &str) -> bool {
    if value.is_empty() || value.len() > 64 {
        return false;
    }
    if value.starts_with("kx-") {
        return valid_token_name(value);
    }
    if !value
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || " #.,%/()-".contains(ch))
    {
        return false;
    }
    match value.find('(') {
        None => true,
        Some(at) => {
            ["rgb", "rgba", "hsl", "hsla", "oklch", "oklab"].contains(&&value[..at])
                && value.ends_with(')')
                && value.matches('(').count() == 1
        }
    }
}

pub fn valid_token_name(name: &str) -> bool {
    name.strip_prefix("kx-").is_some_and(|rest| {
        !rest.is_empty()
            && rest
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn validates_trees_against_the_kit() {
        let tree: Node = serde_json::from_value(json!({
            "component": "List", "children": [
                {"component": "ListRow", "props": {"title": "Draft", "onPress": {"$handler": "h1"}},
                 "slots": {"trailing": [{"component": "Badge", "props": {"text": "3"}}]}}
            ]
        }))
        .unwrap();
        tree.validate().unwrap();
        let bad: Node = serde_json::from_value(
            json!({"component": "Button", "props": {"onPress": "alert(1)"}}),
        )
        .unwrap();
        assert!(bad.validate().is_err());
        let html: Node = serde_json::from_value(json!({"component": "div"})).unwrap();
        assert!(html.validate().is_err());
    }

    #[test]
    fn theme_values_are_never_css() {
        for ok in [
            "#1e1e1e",
            "rgb(30 30 30 / 0.8)",
            "oklch(0.7 0.1 250)",
            "12px",
            "kx-accent",
            "600",
        ] {
            assert!(valid_theme_value(ok), "{ok}");
        }
        for bad in [
            "red; background: url(x)",
            "url(https://x)",
            "var(--x)",
            "rgb(1,2,3) }",
            "@import",
            "expression(1)",
            "calc(1px + 2px)",
        ] {
            assert!(!valid_theme_value(bad), "{bad}");
        }
    }
}
