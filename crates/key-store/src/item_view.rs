// The key facts of any linkable item, for the item view a database row or link opens:
// a source's authors, journal, year, tags and collections; a row's cells and links; how
// many sources a person, journal, topic, tag or collection has. Facts that name other
// items carry them as references, so the view can drill down or open them.
use crate::databases::{Schema, cell_links};
use crate::{ItemRef, Result, Store, e};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemFact {
    pub label: String,
    /// Plain text, when the fact is not (only) a list of items.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub refs: Vec<ItemRef>,
}
fn text(label: &str, value: impl Into<String>) -> ItemFact {
    ItemFact { label: label.into(), text: Some(value.into()), refs: vec![] }
}
fn items(label: &str, refs: Vec<ItemRef>) -> ItemFact {
    ItemFact { label: label.into(), text: None, refs }
}
fn sources(n: i64) -> String {
    format!("{n} {}", if n == 1 { "source" } else { "sources" })
}

/// The display text of a stored cell (options by name, dates as stored, ranges with a dash).
pub fn cell_text(kind: &str, config: &Json, value: &Json) -> Option<String> {
    let option = |id: &Json| {
        config.get("options").and_then(Json::as_array).and_then(|options| options.iter().find(|o| o.get("id") == Some(id)))
            .and_then(|o| o.get("name")).and_then(Json::as_str).map(str::to_owned)
            .or_else(|| id.as_str().map(str::to_owned))
    };
    let out = match (kind, value) {
        (_, Json::Null) => return None,
        ("checkbox", Json::Bool(b)) => (if *b { "Yes" } else { "No" }).to_string(),
        ("select", v) => option(v)?,
        ("multiSelect", Json::Array(values)) => values.iter().filter_map(option).collect::<Vec<_>>().join(", "),
        ("date", Json::Object(range)) => [range.get("start"), range.get("end")].into_iter().flatten().filter_map(Json::as_str).collect::<Vec<_>>().join(" – "),
        (_, Json::String(s)) => s.clone(),
        (_, Json::Number(n)) => n.to_string(),
        (_, Json::Bool(b)) => b.to_string(),
        _ => return None,
    };
    (!out.trim().is_empty()).then_some(out)
}

impl Store {
    pub fn item_facts(&self, item: &ItemRef) -> Result<Vec<ItemFact>> {
        let db = self.read()?;
        let count = |sql: &str| -> Result<i64> { db.query_row(sql, [&item.id], |r| r.get(0)).map_err(e) };
        let mut facts = Vec::new();
        match item.kind.as_str() {
            "source" => {
                drop(db);
                let Some(source) = self.source(&item.id)? else { return Ok(facts) };
                let db = self.read()?;
                let kind = source.field("itemType").filter(|t| !t.is_empty()).unwrap_or(&source.kind).replace('-', " ");
                facts.push(text("Type", kind));
                let mut statement = db.prepare("SELECT person_id FROM source_people WHERE source_id=? ORDER BY rowid").map_err(e)?;
                let people: Vec<String> = statement.query_map([&item.id], |r| r.get(0)).map_err(e)?.collect::<std::result::Result<_, _>>().map_err(e)?;
                if !people.is_empty() {
                    facts.push(items("Authors", people.iter().map(|id| ItemRef::new("person", id, None)).collect()));
                } else if !source.creators.is_empty() {
                    facts.push(text("Authors", source.creators.iter().map(|c| c.display()).collect::<Vec<_>>().join("; ")));
                }
                if let Some(year) = source.fields.get("year").and_then(Json::as_i64) {
                    facts.push(text("Year", year.to_string()));
                }
                match source.field("venueId").filter(|v| !v.is_empty()) {
                    Some(venue) => facts.push(items("Journal", vec![ItemRef::new("venue", venue, None)])),
                    None => {
                        if let Some(container) = source.field("containerTitle").filter(|c| !c.trim().is_empty()) {
                            facts.push(text("Journal", container));
                        }
                    }
                }
                if !source.tags.is_empty() {
                    facts.push(items("Tags", source.tags.iter().map(|t| ItemRef::new("tag", t, None)).collect()));
                }
                if !source.collections.is_empty() {
                    facts.push(items("Collections", source.collections.iter().map(|c| ItemRef::new("collection", c, None)).collect()));
                }
                if let Some(doi) = source.field("doi").filter(|d| !d.trim().is_empty()) {
                    facts.push(text("DOI", doi));
                }
                if let Some(summary) = source.field("abstract").filter(|d| !d.trim().is_empty()) {
                    let short: String = summary.chars().take(600).collect();
                    facts.push(text("Abstract", if short.len() < summary.len() { format!("{}…", short.trim_end()) } else { short }));
                }
            }
            "person" => facts.push(text("In your library", sources(count("SELECT count(DISTINCT source_id) FROM source_people WHERE person_id=?")?))),
            "venue" => facts.push(text("In your library", sources(count("SELECT count(*) FROM sources WHERE venue_id=? AND trashed_at IS NULL")?))),
            "topic" => facts.push(text("In your library", sources(count("SELECT count(*) FROM source_topics WHERE topic_id=?")?))),
            "tag" => facts.push(text("In your library", sources(count("SELECT count(*) FROM sources s, json_each(s.tags) t WHERE s.trashed_at IS NULL AND t.value=?")?))),
            "collection" => {
                facts.push(text("In your library", sources(count("SELECT count(*) FROM source_collections WHERE collection_id=?")?)));
                let parent: Option<String> = db.query_row("SELECT parent_id FROM collections WHERE id=?", [&item.id], |r| r.get(0)).optional().map_err(e)?.flatten();
                if let Some(parent) = parent {
                    facts.push(items("Inside", vec![ItemRef::new("collection", &parent, None)]));
                }
            }
            "note" => {
                let source: Option<String> = db.query_row("SELECT source_id FROM notes WHERE id=?", [&item.id], |r| r.get(0)).optional().map_err(e)?.flatten();
                if let Some(source) = source {
                    facts.push(items("On", vec![ItemRef::new("source", &source, None)]));
                }
            }
            "file" => {
                let path: Option<String> = db.query_row("SELECT path FROM linked_files WHERE id=?", [&item.id], |r| r.get(0)).optional().map_err(e)?;
                if let Some(path) = path {
                    facts.push(text("Location", path));
                }
            }
            "record" => {
                let Some(row_id) = item.anchor.as_deref().and_then(|a| a.strip_prefix("row:")) else { return Ok(facts) };
                let found: Option<(String, Option<String>, Option<String>, String)> = db.query_row(
                    "SELECT r.cells, r.subject_kind, r.subject_id, d.schema FROM db_rows r JOIN db_databases d ON d.id=r.database_id WHERE r.database_id=?1 AND r.id=?2",
                    [&item.id, row_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).optional().map_err(e)?;
                let Some((cells, subject_kind, subject_id, schema)) = found else { return Ok(facts) };
                let cells: Map<String, Json> = serde_json::from_str(&cells).map_err(e)?;
                let schema: Schema = serde_json::from_str(&schema).map_err(e)?;
                if let (Some(kind), Some(id)) = (subject_kind, subject_id) {
                    facts.push(items("Item", vec![ItemRef::new(&kind, &id, None)]));
                }
                for column in &schema.columns {
                    if column.id == schema.title_column && cell_links(&cells, &column.id).is_empty() {
                        continue;
                    }
                    let value = cells.get(&column.id).unwrap_or(&Json::Null);
                    let mut refs: Vec<ItemRef> = if column.kind == "relation" {
                        value.as_array().map(|a| a.iter().filter_map(|v| serde_json::from_value(v.clone()).ok()).collect()).unwrap_or_default()
                    } else {
                        Vec::new()
                    };
                    refs.extend(cell_links(&cells, &column.id));
                    let shown = if column.kind == "relation" || column.id == schema.title_column { None } else { cell_text(&column.kind, &column.config, value) };
                    if shown.is_some() || !refs.is_empty() {
                        facts.push(ItemFact { label: column.name.clone(), text: shown, refs });
                    }
                }
            }
            _ => {}
        }
        Ok(facts)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn source_facts_name_their_people_tags_and_collections() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let collection = store.create_collection("Thesis", None, None).unwrap();
        let source = store.insert_source(serde_json::from_value(json!({"kind":"reference","title":"T","year":2021,"containerTitle":"Nature","tags":["malaria"],"collections":[collection.id],"creators":[{"family":"Okafor","given":"Ada"}]})).unwrap()).unwrap();
        let facts = store.item_facts(&ItemRef::new("source", &source.id, None)).unwrap();
        let labels: Vec<_> = facts.iter().map(|f| f.label.as_str()).collect();
        assert!(labels.contains(&"Authors") && labels.contains(&"Year") && labels.contains(&"Journal"));
        let tags = facts.iter().find(|f| f.label == "Tags").unwrap();
        assert_eq!(tags.refs, vec![ItemRef::new("tag", "malaria", None)]);
        let collections = facts.iter().find(|f| f.label == "Collections").unwrap();
        assert_eq!(collections.refs, vec![ItemRef::new("collection", &collection.id, None)]);
        let tag = store.item_facts(&ItemRef::new("tag", "malaria", None)).unwrap();
        assert_eq!(tag[0].text.as_deref(), Some("1 source"));
    }

    #[test]
    fn row_facts_show_cells_options_relations_and_attached_links() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let schema: Schema = serde_json::from_value(json!({"columns":[
            {"id":"title","name":"Title","type":"title","config":{}},
            {"id":"status","name":"Status","type":"select","config":{"options":[{"id":"o1","name":"Reading"}]}},
            {"id":"note","name":"Note","type":"text","config":{}},
            {"id":"rel","name":"Related","type":"relation","config":{}}
        ],"titleColumn":"title","views":[]})).unwrap();
        store.create_database("db", &schema).unwrap();
        let ops: Vec<crate::databases::DatabaseOp> = serde_json::from_value(json!([
            {"type":"addRow","rowId":"r","rank":"A","cells":{"title":"Row","status":"o1","note":"Read again","rel":[{"kind":"tag","id":"malaria"}]}},
            {"type":"setCellLinks","rowId":"r","columnId":"note","refs":[{"kind":"person","id":"p1"}]}
        ])).unwrap();
        store.apply_database_ops("db", 1, &ops).unwrap();
        let facts = store.item_facts(&ItemRef::new("record", "db", Some("row:r"))).unwrap();
        assert_eq!(facts[0], ItemFact { label: "Status".into(), text: Some("Reading".into()), refs: vec![] });
        assert_eq!(facts[1], ItemFact { label: "Note".into(), text: Some("Read again".into()), refs: vec![ItemRef::new("person", "p1", None)] });
        assert_eq!(facts[2].refs, vec![ItemRef::new("tag", "malaria", None)]);
    }
}
