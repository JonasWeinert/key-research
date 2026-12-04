//! Word Count: counts the words of a selection, or of a library source's title and abstract.
//! Its own actions run in Key's WASM host; reading the source is a call of the typed
//! `key:api` interface `library-source.get`, decided by the kernel as `plugin:org.example.wordcount`.
//! It also contributes a pill action, a side-panel section and a Save-card field to the
//! browser add-on, as data (manifest.json), and a side panel in Key itself drawn with the kit
//! (`key:plugin/ui`): type or paste text and it counts as you go.
use serde_json::{Value, json};

/// Words, characters and minutes to read (at 230 words a minute) of a text.
pub fn count(text: &str) -> Value {
    let words = text.split_whitespace().filter(|w| w.chars().any(char::is_alphanumeric)).count();
    let characters = text.chars().filter(|c| !c.is_whitespace()).count();
    json!({"words": words, "characters": characters, "minutes": words.div_ceil(230)})
}

/// The side panel's section for a page: a kit tree the add-on draws with its own components.
pub fn panel(selection: Option<&str>) -> Value {
    match selection.filter(|s| !s.trim().is_empty()) {
        Some(text) => {
            let c = count(text);
            json!({"component": "Section", "props": {"title": "Word count"}, "children": [
                {"component": "Stack", "props": {"direction": "horizontal", "gap": "small"}, "children": [
                    {"component": "Badge", "props": {"text": format!("{} words", c["words"]), "tone": "info"}},
                    {"component": "Badge", "props": {"text": format!("{} min read", c["minutes"]), "tone": "neutral"}}
                ]},
                {"component": "Text", "props": {"text": format!("{} characters without spaces", c["characters"]), "style": "caption", "tone": "secondary"}}
            ]})
        }
        None => json!({"component": "Section", "props": {"title": "Word count"}, "children": [
            {"component": "Text", "props": {"text": "Select text on the page to count its words.", "style": "caption", "tone": "secondary"}}
        ]}),
    }
}

/// Key's own side panel (`WordCountPanel`): a text area and its count, redrawn on each change.
pub fn counter(text: &str) -> Value {
    let c = count(text);
    json!({"component": "Section", "props": {"title": "Word count"}, "children": [
        {"component": "TextArea", "props": {"value": text, "placeholder": "Type or paste text to count it.", "rows": 6, "onChange": {"$handler": "text"}}},
        {"component": "Stack", "props": {"direction": "horizontal", "gap": "small"}, "children": [
            {"component": "Badge", "props": {"text": format!("{} words", c["words"]), "tone": "info"}},
            {"component": "Badge", "props": {"text": format!("{} min read", c["minutes"]), "tone": "neutral"}}
        ]}
    ]})
}

#[cfg(target_arch = "wasm32")]
mod component {
    wit_bindgen::generate!({
        inline: "package example:wordcount; world wordcount { include key:plugin/ui-plugin@0.1.0; import key:api/%library-source@0.1.0; }",
        path: "../../../crates/key-plugin-host/wit",
        world: "example:wordcount/wordcount",
        generate_all,
    });

    use exports::key::plugin::{handlers, lifecycle, ui};
    use key::api::types::{ActionError, ErrorCode};
    use serde_json::{Value, json};
    use std::cell::RefCell;
    use std::collections::BTreeMap;

    struct WordCount;

    thread_local! {
        /// Each mounted panel's text, by surface.
        static TEXTS: RefCell<BTreeMap<String, String>> = const { RefCell::new(BTreeMap::new()) };
    }

    impl ui::Guest for WordCount {
        fn render(surface: String, component: String, props: String) -> Result<String, ActionError> {
            if component != "WordCountPanel" {
                return Err(error(&component, ErrorCode::UnknownAction, "Word Count draws only WordCountPanel"));
            }
            let p: Value = serde_json::from_str(&props).unwrap_or(Value::Null);
            let text = TEXTS.with(|t| t.borrow_mut().entry(surface).or_insert_with(|| p["text"].as_str().unwrap_or_default().to_string()).clone());
            Ok(super::counter(&text).to_string())
        }
        fn on_ui_event(surface: String, handler: String, args: String) -> Result<String, ActionError> {
            if handler != "text" {
                return Err(error(&handler, ErrorCode::UnknownAction, "No such handler"));
            }
            let args: Value = serde_json::from_str(&args).unwrap_or(Value::Null);
            let text = args[0].as_str().unwrap_or_default().to_string();
            TEXTS.with(|t| t.borrow_mut().insert(surface, text.clone()));
            Ok(super::counter(&text).to_string())
        }
    }

    fn error(action: &str, code: ErrorCode, message: &str) -> ActionError {
        ActionError { action: action.into(), code, message: message.into() }
    }

    impl lifecycle::Guest for WordCount {
        fn activate(_reason: String) {}
        fn deactivate() {}
    }

    impl handlers::Guest for WordCount {
        fn run_action(name: String, params: String) -> Result<String, ActionError> {
            let p: Value = serde_json::from_str(&params).map_err(|_| error(&name, ErrorCode::InvalidParams, "params are not JSON"))?;
            let result = match name.strip_prefix("org.example.wordcount.") {
                Some("count") => super::count(p["text"].as_str().or(p["selection"]["text"].as_str()).unwrap_or_default()),
                Some("panel") => super::panel(p["selection"]["text"].as_str().or(p["selection"].as_str())),
                Some("countSource") => {
                    let params = key::api::library_source::GetParams {
                        id: p["id"].as_str().unwrap_or_default().into(),
                        workspace_id: p["workspaceId"].as_str().unwrap_or_default().into(),
                    };
                    let source: Value = serde_json::from_str(&key::api::library_source::get(&params)?).unwrap_or(Value::Null);
                    let fields = &source["fields"];
                    let text = format!("{} {}", fields["title"].as_str().or(source["title"].as_str()).unwrap_or_default(), fields["abstract"].as_str().unwrap_or_default());
                    let mut c = super::count(&text);
                    c["id"] = json!(p["id"]);
                    c
                }
                Some("tag") => json!({"saved": p["value"], "url": p["url"]}),
                _ => return Err(error(&name, ErrorCode::UnknownAction, "Word Count has no such action")),
            };
            Ok(result.to_string())
        }
    }

    export!(WordCount);
}

#[cfg(test)]
mod tests {
    #[test]
    fn counts_words_and_reading_time() {
        let c = super::count("One two, three — four.\n Five");
        assert_eq!((c["words"].as_u64(), c["minutes"].as_u64()), (Some(5), Some(1)));
        assert_eq!(super::panel(None)["children"][0]["component"], "Text");
        assert_eq!(super::panel(Some("a b c"))["children"][0]["children"][0]["props"]["text"], "3 words");
        assert_eq!(super::counter("a b")["children"][1]["children"][0]["props"]["text"], "2 words");
    }
}
