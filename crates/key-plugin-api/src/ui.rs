//! The declared component kit (Raycast's model: plugins render a tree of the host's own
//! components; the host draws them natively). A sandboxed plugin never sends HTML or CSS: it
//! sends `Node` trees, and event handlers as `{"$handler": "<id>"}` props the shell calls back.
//! The same tree comes from the React reconciler in a JS worker and from WASM components.
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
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
    pub props: &'static [Prop],
    pub slots: &'static [&'static str],
    /// Takes `children`.
    pub container: bool,
}

/// One prop and the values it takes. The shell and the WASM host reject any other value.
pub struct Prop {
    pub name: &'static str,
    pub ty: PropType,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PropType {
    String,
    Number,
    Bool,
    /// One of these strings.
    Enum(&'static [&'static str]),
    /// `{"$handler": "<id>"}`: the shell calls the plugin back.
    Handler,
    /// A catalogue action run directly: `"name"` or `{"name": "...", "params": {...}}`.
    Action,
    /// `[{"value": "...", "label": "..."}]`.
    Options,
    /// A string, a list of strings or null (a list's selection).
    Selection,
}

impl PropType {
    pub fn accepts(self, value: &Value) -> bool {
        match self {
            PropType::String => value.is_string(),
            PropType::Number => value.as_f64().is_some_and(f64::is_finite),
            PropType::Bool => value.is_boolean(),
            PropType::Enum(values) => value.as_str().is_some_and(|v| values.contains(&v)),
            PropType::Handler => {
                value.as_object().is_some_and(|o| o.len() == 1)
                    && value.get("$handler").and_then(Value::as_str).is_some()
            }
            PropType::Action => match value {
                Value::String(name) => !name.is_empty(),
                Value::Object(o) => {
                    o.get("name")
                        .and_then(Value::as_str)
                        .is_some_and(|n| !n.is_empty())
                        && o.get("params").is_none_or(Value::is_object)
                        && o.keys().all(|k| k == "name" || k == "params")
                }
                _ => false,
            },
            PropType::Options => value.as_array().is_some_and(|options| {
                options.iter().all(|o| {
                    o.as_object().is_some_and(|o| {
                        o.get("value").is_some_and(Value::is_string)
                            && o.get("label").is_some_and(Value::is_string)
                            && o.keys().all(|k| k == "value" || k == "label")
                    })
                })
            }),
            PropType::Selection => {
                value.is_null()
                    || value.is_string()
                    || value
                        .as_array()
                        .is_some_and(|a| a.iter().all(Value::is_string))
            }
        }
    }

    fn describe(self) -> Value {
        match self {
            PropType::String => json!({"type": "string"}),
            PropType::Number => json!({"type": "number"}),
            PropType::Bool => json!({"type": "bool"}),
            PropType::Enum(values) => json!({"type": "enum", "values": values}),
            PropType::Handler => json!({"type": "handler"}),
            PropType::Action => json!({"type": "action"}),
            PropType::Options => json!({"type": "options"}),
            PropType::Selection => json!({"type": "selection"}),
        }
    }
}

const fn c(
    name: &'static str,
    props: &'static [Prop],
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

const fn p(name: &'static str, ty: PropType) -> Prop {
    Prop { name, ty }
}

use PropType::{Action, Bool, Handler, Number, Options, Selection, String as Str};
const TONES: PropType = PropType::Enum(&[
    "default",
    "secondary",
    "accent",
    "success",
    "warning",
    "danger",
]);
const BADGE_TONES: PropType = PropType::Enum(&["neutral", "info", "success", "warning", "danger"]);

/// The kit's version; it grows by minor versions.
pub const KIT_VERSION: &str = "0.1";

/// Version 0.1 of the kit. Every entry maps to one shell component (design-system `List`,
/// `ListRow`, `SectionHeader`, `Toolbar`, `FieldRow`, …) so a plugin looks like Key.
pub const COMPONENTS: &[ComponentSpec] = &[
    c(
        "Stack",
        &[
            p("direction", PropType::Enum(&["vertical", "horizontal"])),
            p("gap", PropType::Enum(&["none", "small", "medium", "large"])),
            p(
                "align",
                PropType::Enum(&["start", "center", "end", "stretch"]),
            ),
        ],
        &[],
        true,
    ),
    c(
        "Section",
        &[p("title", Str), p("footer", Str)],
        &["accessory"],
        true,
    ),
    c("Form", &[p("onSubmit", Handler)], &[], true),
    c(
        "FieldRow",
        &[p("label", Str), p("explanation", Str)],
        &["control"],
        false,
    ),
    c("Toolbar", &[], &[], true),
    c("Divider", &[], &[], false),
    c(
        "Text",
        &[
            p("text", Str),
            p(
                "style",
                PropType::Enum(&["body", "caption", "headline", "title", "monospaced"]),
            ),
            p("tone", TONES),
            p("lines", Number),
            p("selectable", Bool),
        ],
        &[],
        false,
    ),
    c("Markdown", &[p("source", Str)], &[], false),
    c("Code", &[p("text", Str), p("language", Str)], &[], false),
    c("Icon", &[p("name", Str), p("tone", TONES)], &[], false),
    c(
        "Image",
        &[
            p("src", Str),
            p("alt", Str),
            p("width", Number),
            p("height", Number),
        ],
        &[],
        false,
    ),
    c(
        "Badge",
        &[p("text", Str), p("tone", BADGE_TONES)],
        &[],
        false,
    ),
    c(
        "Button",
        &[
            p("title", Str),
            p("icon", Str),
            p(
                "variant",
                PropType::Enum(&["primary", "secondary", "ghost", "danger"]),
            ),
            p("disabled", Bool),
            p("onPress", Handler),
            p("action", Action),
        ],
        &[],
        false,
    ),
    c(
        "IconButton",
        &[
            p("icon", Str),
            p("label", Str),
            p("disabled", Bool),
            p("onPress", Handler),
            p("action", Action),
        ],
        &[],
        false,
    ),
    c(
        "TextField",
        &[
            p("value", Str),
            p("placeholder", Str),
            p("disabled", Bool),
            p("onChange", Handler),
            p("onSubmit", Handler),
        ],
        &[],
        false,
    ),
    c(
        "SearchField",
        &[
            p("value", Str),
            p("placeholder", Str),
            p("onChange", Handler),
            p("onSubmit", Handler),
        ],
        &[],
        false,
    ),
    c(
        "TextArea",
        &[
            p("value", Str),
            p("placeholder", Str),
            p("rows", Number),
            p("onChange", Handler),
        ],
        &[],
        false,
    ),
    c(
        "Checkbox",
        &[
            p("label", Str),
            p("checked", Bool),
            p("disabled", Bool),
            p("onChange", Handler),
        ],
        &[],
        false,
    ),
    c(
        "Switch",
        &[
            p("checked", Bool),
            p("disabled", Bool),
            p("onChange", Handler),
        ],
        &[],
        false,
    ),
    c(
        "Select",
        &[
            p("value", Str),
            p("options", Options),
            p("disabled", Bool),
            p("onChange", Handler),
        ],
        &[],
        false,
    ),
    c(
        "Segmented",
        &[
            p("value", Str),
            p("options", Options),
            p("onChange", Handler),
        ],
        &[],
        false,
    ),
    c(
        "List",
        &[
            p("selection", Selection),
            p("onSelect", Handler),
            p("onOpen", Handler),
            p("emptyTitle", Str),
        ],
        &[],
        true,
    ),
    c(
        "ListRow",
        &[
            p("title", Str),
            p("subtitle", Str),
            p("icon", Str),
            p("onPress", Handler),
        ],
        &["trailing"],
        false,
    ),
    c(
        "ItemRow",
        &[p("itemId", Str), p("onPress", Handler)],
        &["trailing"],
        false,
    ),
    c(
        "EmptyState",
        &[p("title", Str), p("message", Str), p("icon", Str)],
        &["actions"],
        false,
    ),
    c(
        "Progress",
        &[p("value", Number), p("label", Str)],
        &[],
        false,
    ),
    c("Spinner", &[p("label", Str)], &[], false),
];

/// The kit as JSON, committed as `schema/key-kit.json` for the shell's validator and the TS
/// UI kit (one source of truth with the WASM host).
pub fn kit_schema() -> Value {
    let components: Map<String, Value> = COMPONENTS
        .iter()
        .map(|spec| {
            let props: Map<String, Value> = spec
                .props
                .iter()
                .map(|prop| (prop.name.to_string(), prop.ty.describe()))
                .collect();
            (
                spec.name.to_string(),
                json!({"props": props, "slots": spec.slots, "container": spec.container}),
            )
        })
        .collect();
    json!({"version": KIT_VERSION, "components": components})
}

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
        for (name, value) in &self.props {
            let prop = spec
                .props
                .iter()
                .find(|p| p.name == name)
                .ok_or_else(|| format!("{} has no prop {name}", spec.name))?;
            if !prop.ty.accepts(value) {
                return Err(match prop.ty {
                    PropType::Handler => {
                        format!("{}.{name} must be a $handler reference", spec.name)
                    }
                    ty => format!("{}.{name} is not a valid {ty:?}", spec.name),
                });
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
    fn prop_values_are_typed() {
        let ok: Node = serde_json::from_value(json!({
            "component": "Stack", "props": {"direction": "horizontal", "gap": "small"}, "children": [
                {"component": "Button", "props": {"title": "Tag", "action": {"name": "library.source.tag", "params": {"ids": []}}}},
                {"component": "Segmented", "props": {"value": "a", "options": [{"value": "a", "label": "A"}]}},
                {"component": "List", "props": {"selection": ["a"]}}
            ]
        }))
        .unwrap();
        ok.validate().unwrap();
        for bad in [
            json!({"component": "Text", "props": {"text": 3}}),
            json!({"component": "Text", "props": {"style": "blink"}}),
            json!({"component": "Stack", "props": {"gap": 12}}),
            json!({"component": "Button", "props": {"onPress": {"$handler": "h", "x": 1}}}),
            json!({"component": "Button", "props": {"action": {"name": "a", "run": "x"}}}),
            json!({"component": "Select", "props": {"options": [{"value": "a"}]}}),
            json!({"component": "Progress", "props": {"value": "half"}}),
        ] {
            let node: Node = serde_json::from_value(bad.clone()).unwrap();
            assert!(node.validate().is_err(), "{bad}");
        }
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
