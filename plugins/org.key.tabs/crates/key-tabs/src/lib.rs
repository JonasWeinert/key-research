//! org.key.tabs (roadmap S7): bookmarks for any tab and saved sets of tabs.
//!
//! - Bookmarks ([`saved::Bookmark`]): a title and the tab's TabRef (shared/tab-ref.ts), in an
//!   order people choose; at most 500 a workspace.
//! - Tab sets ([`saved::TabSet`]): the shell's saved tabs (its groups, the active group, tag
//!   groups) under a name, to open again; at most 100 a workspace.
//!
//! Both are the workspace's plugin records (`key_store::plugin_data`); the crate checks their
//! shape and size and keeps them as they came. The shell's palette rows and sheets use them.
//! Turned off, its actions are refused and the records stay.
pub mod saved;

use key_plugin::{Host, Instance, Store, arg};
use serde_json::{Value as Json, json};
use std::sync::Arc;

key_plugin::register! {
    id: "org.key.tabs",
    manifest: "../../../manifest.json",
    commands: ["tabs_"],
    start: TabsPlugin::start,
    actions: {
        "tabs.bookmark.list" => "tabs_bookmark_list",
        "tabs.bookmark.add" => "tabs_bookmark_add",
        "tabs.bookmark.rename" => "tabs_bookmark_rename",
        "tabs.bookmark.remove" => "tabs_bookmark_remove",
        "tabs.bookmark.reorder" => "tabs_bookmark_reorder",
        "tabs.set.list" => "tabs_set_list",
        "tabs.set.get" => "tabs_set_get",
        "tabs.set.save" => "tabs_set_save",
        "tabs.set.rename" => "tabs_set_rename",
        "tabs.set.remove" => "tabs_set_remove",
    },
}

/// The plugin in one workspace host.
pub struct TabsPlugin {
    store: Store,
}

impl TabsPlugin {
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self { store: host.store.clone() }))
    }

    fn run(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        let tabs = saved::Tabs(&self.store);
        let id = || arg::<String>(args, "id");
        Some(match command {
            "tabs_bookmark_list" => tabs.bookmarks().map(|b| json!(b)),
            "tabs_bookmark_add" => (|| tabs.add_bookmark(&arg::<String>(args, "title")?, arg(args, "ref")?).map(|b| json!(b)))(),
            "tabs_bookmark_rename" => (|| tabs.rename_bookmark(&id()?, &arg::<String>(args, "title")?).map(|b| json!(b)))(),
            "tabs_bookmark_remove" => (|| tabs.remove_bookmark(&id()?).map(|removed| json!({ "removed": removed })))(),
            "tabs_bookmark_reorder" => arg::<Vec<String>>(args, "ids").and_then(|ids| tabs.reorder_bookmarks(&ids)).map(|b| json!(b)),
            "tabs_set_list" => tabs.sets().map(|s| json!(s)),
            "tabs_set_get" => (|| tabs.set(&id()?).map(|s| json!(s)))(),
            "tabs_set_save" => (|| {
                let set_id: Option<String> = arg(args, "id")?;
                tabs.save_set(&arg::<String>(args, "name")?, arg(args, "tabs")?, set_id.as_deref()).map(|s| json!(s))
            })(),
            "tabs_set_rename" => (|| tabs.rename_set(&id()?, &arg::<String>(args, "name")?).map(|s| json!(s)))(),
            "tabs_set_remove" => (|| tabs.remove_set(&id()?).map(|removed| json!({ "removed": removed })))(),
            _ => return None,
        })
    }
}

impl Instance for TabsPlugin {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        self.run(command, args)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plugins() -> (tempfile::TempDir, key_plugin::Plugins) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        (dir, key_plugin::Plugins::new(vec![plugin()], Host::new(store)))
    }

    fn run(plugins: &key_plugin::Plugins, action: &str, params: Json) -> Result<Json, String> {
        let mut params = params;
        params["workspaceId"] = json!("w1");
        let prepared = plugins.prepare(action, params).unwrap().map_err(|e| format!("{e:?}"))?;
        plugins.dispatch(prepared.command, &prepared.args).unwrap()
    }

    fn ids(list: &Json) -> Vec<String> {
        list.as_array().unwrap().iter().map(|b| b["id"].as_str().unwrap().to_string()).collect()
    }

    #[test]
    fn bookmarks_are_added_listed_renamed_reordered_and_removed() {
        let (_dir, plugins) = plugins();
        assert_eq!(run(&plugins, "tabs.bookmark.list", json!({})).unwrap(), json!([]));
        let note = json!({"type": "content", "section": "note", "noteId": "n1", "title": "Draft"});
        let a = run(&plugins, "tabs.bookmark.add", json!({"title": "  Draft  ", "ref": note})).unwrap();
        assert_eq!((a["title"].as_str(), &a["ref"]), (Some("Draft"), &note));
        assert!(a["created"].as_i64().unwrap() > 0 && !a["id"].as_str().unwrap().is_empty());
        assert!(a.get("order").is_none(), "the order is the list's, not the bookmark's");
        let b = run(&plugins, "tabs.bookmark.add", json!({"title": "Home", "ref": {"type": "home"}})).unwrap();
        let c = run(&plugins, "tabs.bookmark.add", json!({"title": "Web", "ref": {"type": "web", "url": "https://example.org", "title": "Example"}})).unwrap();
        let (a, b, c) = (a["id"].as_str().unwrap().to_string(), b["id"].as_str().unwrap().to_string(), c["id"].as_str().unwrap().to_string());
        assert_eq!(ids(&run(&plugins, "tabs.bookmark.list", json!({})).unwrap()), [a.as_str(), b.as_str(), c.as_str()]);

        let renamed = run(&plugins, "tabs.bookmark.rename", json!({"id": b, "title": "Start"})).unwrap();
        assert_eq!(renamed["title"], "Start");
        assert!(run(&plugins, "tabs.bookmark.rename", json!({"id": "nope", "title": "X"})).is_err());

        let reordered = run(&plugins, "tabs.bookmark.reorder", json!({"ids": [c]})).unwrap();
        assert_eq!(ids(&reordered), [c.as_str(), a.as_str(), b.as_str()]);
        let listed = run(&plugins, "tabs.bookmark.list", json!({})).unwrap();
        assert_eq!(ids(&listed), [c.as_str(), a.as_str(), b.as_str()]);
        assert_eq!(listed[2]["title"], "Start");

        assert_eq!(run(&plugins, "tabs.bookmark.remove", json!({"id": a})).unwrap(), json!({"removed": true}));
        assert_eq!(run(&plugins, "tabs.bookmark.remove", json!({"id": a})).unwrap(), json!({"removed": false}));
        assert_eq!(ids(&run(&plugins, "tabs.bookmark.list", json!({})).unwrap()), [c.as_str(), b.as_str()]);
    }

    #[test]
    fn bookmarks_refuse_a_bad_ref_an_empty_title_and_too_much() {
        let (dir, plugins) = plugins();
        // The manifest's schema refuses a ref without a type; the crate refuses what gets past it.
        assert!(run(&plugins, "tabs.bookmark.add", json!({"title": "X", "ref": {"url": "x"}})).is_err());
        assert!(run(&plugins, "tabs.bookmark.add", json!({"title": "X", "ref": "home"})).is_err());
        let tabs = TabsPlugin { store: Store::open(dir.path()).unwrap() };
        assert!(tabs.dispatch("tabs_bookmark_add", &json!({"title": "X", "ref": {"type": " "}})).unwrap().unwrap_err().contains("type"));
        assert!(tabs.dispatch("tabs_bookmark_add", &json!({"title": "X", "ref": {"type": 3}})).unwrap().is_err());
        assert!(run(&plugins, "tabs.bookmark.add", json!({"title": "   ", "ref": {"type": "home"}})).unwrap_err().contains("empty"));
        assert!(run(&plugins, "tabs.bookmark.add", json!({"title": "x".repeat(201), "ref": {"type": "home"}})).is_err());
        assert!(run(&plugins, "tabs.bookmark.add", json!({"title": "é".repeat(200), "ref": {"type": "home"}})).is_ok());
        let big = json!({"type": "view", "view": "v", "title": "x".repeat(saved::MAX_REF_BYTES)});
        assert!(run(&plugins, "tabs.bookmark.add", json!({"title": "Big", "ref": big})).unwrap_err().contains("KiB"));
        let added = run(&plugins, "tabs.bookmark.list", json!({})).unwrap();
        assert_eq!(added.as_array().unwrap().len(), 1);
        let id = added[0]["id"].clone();
        assert!(run(&plugins, "tabs.bookmark.rename", json!({"id": id, "title": ""})).is_err());
        // Extra parameters are refused by the closed schema.
        assert!(run(&plugins, "tabs.bookmark.list", json!({"extra": 1})).is_err());
        for i in 1..saved::MAX_BOOKMARKS {
            run(&plugins, "tabs.bookmark.add", json!({"title": format!("B{i}"), "ref": {"type": "home"}})).unwrap();
        }
        assert!(run(&plugins, "tabs.bookmark.add", json!({"title": "One more", "ref": {"type": "home"}})).unwrap_err().contains("500"));
    }

    fn saved_tabs(titles: &[&[&str]]) -> Json {
        let groups: Vec<Json> = titles
            .iter()
            .map(|tabs| json!({"tabs": tabs.iter().map(|t| json!({"view": {"type": "content", "section": "note", "noteId": t, "title": t}})).collect::<Vec<_>>(), "active": 0, "size": 1}))
            .collect();
        json!({"groups": groups, "active": 0})
    }

    #[test]
    fn sets_are_saved_got_listed_renamed_replaced_and_removed() {
        let (_dir, plugins) = plugins();
        assert_eq!(run(&plugins, "tabs.set.list", json!({})).unwrap(), json!([]));
        let tabs = saved_tabs(&[&["a", "b"], &["c"]]);
        let first = run(&plugins, "tabs.set.save", json!({"name": " Chapter 2 ", "tabs": tabs})).unwrap();
        assert_eq!((first["name"].as_str(), &first["tabs"]), (Some("Chapter 2"), &tabs));
        assert_eq!(first["created"], first["updated"]);
        let id = first["id"].as_str().unwrap().to_string();
        let second = run(&plugins, "tabs.set.save", json!({"name": "Reading", "tabs": saved_tabs(&[&["x"]]), "id": null})).unwrap();

        assert_eq!(run(&plugins, "tabs.set.get", json!({"id": id})).unwrap(), first);
        assert!(run(&plugins, "tabs.set.get", json!({"id": "nope"})).is_err());

        let list = run(&plugins, "tabs.set.list", json!({})).unwrap();
        assert_eq!(list.as_array().unwrap().len(), 2);
        let summary = list.as_array().unwrap().iter().find(|s| s["id"] == id.as_str()).unwrap();
        assert_eq!(summary, &json!({"id": id, "name": "Chapter 2", "tabCount": 3, "created": first["created"], "updated": first["updated"]}));
        assert!(summary.get("tabs").is_none());

        let renamed = run(&plugins, "tabs.set.rename", json!({"id": id, "name": "Chapter two"})).unwrap();
        assert_eq!((renamed["name"].as_str(), &renamed["tabs"], &renamed["created"]), (Some("Chapter two"), &tabs, &first["created"]));

        // Saving with an id replaces its name and tabs, keeping when it was first saved.
        let replaced = run(&plugins, "tabs.set.save", json!({"id": id, "name": "Chapter 2 again", "tabs": saved_tabs(&[&["d"]])})).unwrap();
        assert_eq!((replaced["id"].as_str(), replaced["name"].as_str(), &replaced["created"]), (Some(id.as_str()), Some("Chapter 2 again"), &first["created"]));
        assert!(replaced["updated"].as_i64() >= first["updated"].as_i64());
        assert_eq!(run(&plugins, "tabs.set.get", json!({"id": id})).unwrap()["tabs"], saved_tabs(&[&["d"]]));
        assert_eq!(run(&plugins, "tabs.set.list", json!({})).unwrap().as_array().unwrap().len(), 2);
        assert!(run(&plugins, "tabs.set.save", json!({"id": "nope", "name": "X", "tabs": tabs})).is_err());

        assert_eq!(run(&plugins, "tabs.set.remove", json!({"id": second["id"]})).unwrap(), json!({"removed": true}));
        assert_eq!(run(&plugins, "tabs.set.remove", json!({"id": second["id"]})).unwrap(), json!({"removed": false}));
        assert_eq!(ids(&run(&plugins, "tabs.set.list", json!({})).unwrap()), [id.as_str()]);
    }

    #[test]
    fn sets_refuse_bad_tabs_an_empty_name_and_too_much() {
        let (dir, plugins) = plugins();
        assert!(run(&plugins, "tabs.set.save", json!({"name": "", "tabs": saved_tabs(&[&["a"]])})).is_err());
        assert!(run(&plugins, "tabs.set.save", json!({"name": "X", "tabs": {"active": 0}})).is_err());
        assert!(run(&plugins, "tabs.set.save", json!({"name": "X", "tabs": saved_tabs(&[&["a"] as &[&str]; 7])})).is_err());
        let direct = TabsPlugin { store: Store::open(dir.path()).unwrap() };
        assert!(direct.dispatch("tabs_set_save", &json!({"name": "X", "tabs": {"groups": vec![json!([]); 7]}})).unwrap().unwrap_err().contains("6"));
        assert!(direct.dispatch("tabs_set_save", &json!({"name": "X", "tabs": {"groups": "no"}})).unwrap().is_err());
        let long = "x".repeat(saved::MAX_TABS_BYTES);
        assert!(run(&plugins, "tabs.set.save", json!({"name": "Big", "tabs": saved_tabs(&[&[long.as_str()]])})).unwrap_err().contains("KiB"));
        let set = run(&plugins, "tabs.set.save", json!({"name": "Ok", "tabs": saved_tabs(&[&["a"]])})).unwrap();
        assert!(run(&plugins, "tabs.set.rename", json!({"id": set["id"], "name": "  "})).is_err());
        for i in 1..saved::MAX_SETS {
            run(&plugins, "tabs.set.save", json!({"name": format!("S{i}"), "tabs": {"groups": []}})).unwrap();
        }
        assert!(run(&plugins, "tabs.set.save", json!({"name": "One more", "tabs": {"groups": []}})).unwrap_err().contains("100"));
        // Replacing one is not one more.
        assert!(run(&plugins, "tabs.set.save", json!({"id": set["id"], "name": "Ok", "tabs": {"groups": []}})).is_ok());
    }
}
