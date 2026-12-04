// Writing back to Zotero: what a change made in Key is called there. The sync finds the
// values changed in Key alone (sync.rs); this turns them into one write for the Key Sync
// plugin, which checks each field against the item's type before it saves.
use crate::{
    plugin::{PCreator, Record},
    sync::Push,
};
use key_store::Creator;
use serde_json::{Value as Json, json};

/// Key's columns that Zotero has a field for, with Zotero's names for it. The plugin takes
/// the first that the item's type has (also through Zotero's base fields: `publicationTitle`
/// stands for `bookTitle` on a chapter).
const FIELDS: &[(&str, &[&str])] = &[
    ("title", &["title"]),
    ("shortTitle", &["shortTitle"]),
    ("date", &["date"]),
    (
        "containerTitle",
        &["publicationTitle", "bookTitle", "proceedingsTitle", "websiteTitle", "blogTitle", "forumTitle", "programTitle", "encyclopediaTitle", "dictionaryTitle", "seriesTitle"],
    ),
    ("containerShort", &["journalAbbreviation"]),
    ("volume", &["volume"]),
    ("issue", &["issue"]),
    ("pages", &["pages"]),
    ("edition", &["edition"]),
    ("series", &["series"]),
    ("publisher", &["publisher", "company", "label", "distributor", "network", "studio"]),
    ("place", &["place"]),
    ("institution", &["institution", "university"]),
    ("genre", &["genre", "websiteType", "reportType", "thesisType", "videoRecordingFormat", "audioRecordingFormat", "artworkMedium", "type", "medium"]),
    ("doi", &["DOI"]),
    ("isbn", &["ISBN"]),
    ("issn", &["ISSN"]),
    ("url", &["url"]),
    ("abstract", &["abstractNote"]),
    ("language", &["language"]),
    ("rights", &["rights"]),
    ("citationKey", &["citationKey"]),
    ("extra", &["extra"]),
    // Zotero keeps the year inside the date.
    ("year", &["date"]),
];

/// The values of a source the sync keeps a base for even when Zotero has none, so a field
/// first filled in Key is seen as a change: "f:title", "f:doi", …
pub(crate) fn tracked() -> impl Iterator<Item = String> {
    FIELDS.iter().map(|(name, _)| format!("f:{name}"))
}

/// Zotero's names for a value of the sync's view ("f:<column>" or "p:<property>").
fn zotero_names(name: &str) -> Vec<String> {
    if let Some(column) = name.strip_prefix("f:") {
        return FIELDS.iter().find(|(key, _)| *key == column).map(|(_, names)| names.iter().map(|n| n.to_string()).collect()).unwrap_or_default();
    }
    match name.strip_prefix("p:") {
        Some("Conference") => vec!["conferenceName".into()],
        Some("Pages (total)") => vec!["numPages".into()],
        Some(label) => unlabel(label).into_iter().collect(),
        None => Vec::new(),
    }
}

/// Whether a change to this value in Key can be sent to Zotero.
pub(crate) fn pushable(name: &str) -> bool {
    !zotero_names(name).is_empty()
}

/// "Call number" → "callNumber": the Zotero field a property was named after (see `label`).
fn unlabel(label: &str) -> Option<String> {
    let mut out = String::new();
    let mut upper = false;
    for (index, c) in label.chars().enumerate() {
        if c == ' ' {
            upper = true;
        } else if !c.is_ascii_alphanumeric() {
            return None;
        } else if index == 0 {
            out.extend(c.to_lowercase());
        } else if upper {
            out.extend(c.to_uppercase());
            upper = false;
        } else {
            out.push(c);
        }
    }
    (!out.is_empty()).then_some(out)
}

fn text(value: &Json) -> String {
    match value {
        Json::String(s) => s.trim().to_string(),
        Json::Number(n) => n.as_i64().map(|i| i.to_string()).unwrap_or_else(|| n.to_string()),
        Json::Bool(b) => b.to_string(),
        _ => String::new(),
    }
}

/// One item's write for the plugin's `write` endpoint. `record` is the item as last
/// fetched: its stamp lets the plugin refuse the write when Zotero changed since, and a
/// field or creator it already has keeps its Zotero name and role.
pub(crate) fn op(record: &Record, push: &Push) -> Json {
    let fields: Vec<Json> = push
        .values
        .iter()
        .map(|(name, value)| {
            let mut names = zotero_names(name);
            // The field this item already keeps the value in comes first.
            if let Some(at) = names.iter().position(|n| record.fields.contains_key(n)) {
                let used = names.remove(at);
                names.insert(0, used);
            }
            json!({"id": name, "names": names, "value": text(value)})
        })
        .collect();
    let mut op = json!({
        "key": push.key,
        "stamp": record.stamp,
        "fields": fields,
        "addTags": push.add_tags,
        "removeTags": push.remove_tags,
        "addCollections": push.add_collections,
        "removeCollections": push.remove_collections,
    });
    if let Some(creators) = &push.creators {
        op["creators"] = Json::from(creators.iter().filter_map(|c| creator(record, c)).collect::<Vec<_>>());
    }
    op
}

/// One item's change for the Zotero Web API (`PATCH …/items/<key>`): only the fields that
/// changed, under the names the item's type has. The API sends every field an item's type
/// has (empty ones as ""), so a value with no such field is skipped here and reported, as the
/// plugin does. Tags and collections go as whole lists. Returns the body and the skipped names.
pub(crate) fn web_patch(record: &Record, push: &Push) -> (Json, Vec<String>) {
    let mut body = serde_json::Map::new();
    let mut skipped = Vec::new();
    for (name, value) in &push.values {
        match zotero_names(name).into_iter().find(|n| record.fields.contains_key(n)) {
            Some(field) => {
                body.insert(field, Json::String(text(value)));
            }
            None => skipped.push(name.clone()),
        }
    }
    if let Some(creators) = &push.creators {
        body.insert("creators".into(), Json::from(creators.iter().filter_map(|c| creator(record, c)).collect::<Vec<_>>()));
    }
    let lower = |s: &String| s.to_lowercase();
    if !push.add_tags.is_empty() || !push.remove_tags.is_empty() {
        let mut tags: Vec<String> = record.tags.iter().filter(|t| !push.remove_tags.iter().any(|r| lower(r) == lower(t))).cloned().collect();
        for tag in &push.add_tags {
            if !tags.iter().any(|t| lower(t) == lower(tag)) {
                tags.push(tag.clone());
            }
        }
        body.insert("tags".into(), Json::from(tags.into_iter().map(|tag| json!({"tag": tag})).collect::<Vec<_>>()));
    }
    if !push.add_collections.is_empty() || !push.remove_collections.is_empty() {
        let mut collections: Vec<String> = record.collections.iter().filter(|c| !push.remove_collections.contains(c)).cloned().collect();
        for key in &push.add_collections {
            if !collections.contains(key) {
                collections.push(key.clone());
            }
        }
        body.insert("collections".into(), Json::from(collections));
    }
    (Json::Object(body), skipped)
}

/// A creator as Zotero writes it. One the item already has (same name and role as Key
/// reads them) goes back exactly as it was, so roles Key folds into "author" survive.
fn creator(record: &Record, creator: &Creator) -> Option<Json> {
    let plain = |c: &Creator| (c.family.clone().unwrap_or_default(), c.given.clone().unwrap_or_default(), c.literal.clone().unwrap_or_default(), c.role.clone());
    let as_key = |p: &PCreator| crate::snapshot::creator(p.first_name.clone(), p.last_name.clone().or_else(|| p.name.clone()), p.name.is_some(), &p.creator_type);
    if let Some(existing) = record.creators.iter().find(|p| plain(&as_key(p)) == plain(creator)) {
        return serde_json::to_value(existing).ok().map(strip_nulls);
    }
    let role = match creator.role.as_str() {
        "container-author" => "bookAuthor",
        "" => "author",
        other => other,
    };
    let filled = |v: &Option<String>| v.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(String::from);
    match (filled(&creator.family), filled(&creator.given), filled(&creator.literal)) {
        (Some(family), given, _) => Some(json!({"creatorType": role, "lastName": family, "firstName": given.unwrap_or_default()})),
        (None, _, Some(literal)) => Some(json!({"creatorType": role, "name": literal})),
        (None, Some(given), None) => Some(json!({"creatorType": role, "name": given})),
        (None, None, None) => None,
    }
}

fn strip_nulls(mut value: Json) -> Json {
    if let Some(object) = value.as_object_mut() {
        object.retain(|_, v| !v.is_null());
    }
    value
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_fields_as_zotero_does() {
        assert_eq!(zotero_names("f:doi"), vec!["DOI"]);
        assert_eq!(zotero_names("p:Call number"), vec!["callNumber"]);
        assert_eq!(zotero_names("p:Conference"), vec!["conferenceName"]);
        assert!(!pushable("f:filePath") && !pushable("kind") && !pushable("p:Über"));
        assert!(tracked().any(|n| n == "f:year"));
    }

    #[test]
    fn builds_a_write_that_keeps_what_the_item_has() {
        let record: Record = serde_json::from_value(json!({
            "key": "ITEM1", "stamp": "s1", "itemType": "bookSection",
            "fields": {"title": "Old", "bookTitle": "A Volume"},
            "creators": [{"creatorType": "contributor", "firstName": "Ada", "lastName": "Byron"}]
        }))
        .unwrap();
        let push = Push {
            key: "ITEM1".into(),
            values: vec![("f:containerTitle".into(), json!("A New Volume")), ("f:year".into(), json!(2021))],
            creators: Some(vec![
                Creator { family: Some("Byron".into()), given: Some("Ada".into()), role: "author".into(), ..Default::default() },
                Creator { literal: Some("WHO".into()), role: "container-author".into(), ..Default::default() },
            ]),
            add_tags: vec!["new".into()],
            ..Default::default()
        };
        let op = op(&record, &push);
        assert_eq!(op["stamp"], "s1");
        assert_eq!(op["fields"][0]["names"][0], "bookTitle");
        assert_eq!(op["fields"][1], json!({"id": "f:year", "names": ["date"], "value": "2021"}));
        assert_eq!(op["creators"][0], json!({"creatorType": "contributor", "firstName": "Ada", "lastName": "Byron"}));
        assert_eq!(op["creators"][1], json!({"creatorType": "bookAuthor", "name": "WHO"}));
        assert_eq!(op["addTags"], json!(["new"]));
    }

    #[test]
    fn builds_a_web_api_patch_with_the_fields_the_type_has() {
        let record: Record = serde_json::from_value(json!({
            "key": "ITEM1", "stamp": "7", "itemType": "bookSection",
            "fields": {"title": "Old", "bookTitle": "A Volume", "date": "", "callNumber": ""},
            "tags": ["keep", "drop"], "collections": ["C1"]
        }))
        .unwrap();
        let push = Push {
            key: "ITEM1".into(),
            values: vec![("f:containerTitle".into(), json!("New")), ("f:doi".into(), json!("10.1/x")), ("p:Call number".into(), json!("QA1"))],
            add_tags: vec!["new".into()],
            remove_tags: vec!["Drop".into()],
            add_collections: vec!["C2".into()],
            ..Default::default()
        };
        let (body, skipped) = web_patch(&record, &push);
        assert_eq!(body, json!({"bookTitle": "New", "callNumber": "QA1", "tags": [{"tag": "keep"}, {"tag": "new"}], "collections": ["C1", "C2"]}));
        assert_eq!(skipped, vec!["f:doi".to_string()]);
    }
}
