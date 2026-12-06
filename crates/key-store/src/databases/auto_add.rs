//! Adding many library items to a database at once, and rules that keep adding new ones.
//!
//! When one item is added, the user can add all items of its kind, or a subset narrowed by
//! the library's filters (the same `Filter` tokens the search field and smart queries use),
//! pre-filled from the item's own properties: same journal, author, tag, collection, type
//! or year. An auto-add rule keeps that choice: the host runs it after library changes, at
//! idle priority, and it adds each matching item once. Items a rule has considered are
//! remembered, so a row the user deletes does not come back. Each rule is also an automation
//! (org.key.automations, `automations::auto_add_automation`): that is what runs it after a
//! library change, and where it can be paused or deleted with the person's other automations.
use super::*;
use crate::smart_query::QueryFilter;
use crate::{Filter, ListQuery};
use rusqlite::params_from_iter;

/// Item kinds a database can add in bulk. Only sources take filters.
pub const ADDABLE_KINDS: &[&str] = &["source", "note", "canvas", "person", "venue", "topic", "tag", "collection", "file"];
/// The most items one bulk add or rule run considers.
pub const ADD_LIMIT: usize = 20_000;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AddChoice {
    /// `all` or the property it narrows by (`venue`, `person`, `tag`, `collection`, `itemType`, `year`).
    pub id: String,
    pub label: String,
    pub kind: String,
    /// Filter tokens as the search field shows them; empty for all of the kind.
    pub filters: Vec<QueryFilter>,
    pub count: usize,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AddChoices {
    pub kind: String,
    /// "sources", "people" …
    pub kind_label: String,
    pub all: AddChoice,
    pub subsets: Vec<AddChoice>,
    /// The item already has a row in this database.
    pub present: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AutoAddRule {
    pub id: String,
    pub database_id: String,
    pub kind: String,
    pub filters: Vec<Filter>,
    pub label: String,
    pub created_at: i64,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddMatchingResult {
    /// Items that matched.
    pub matched: usize,
    /// Rows added (items already in the database are skipped).
    pub added: Vec<String>,
    pub revision: i64,
    pub entry: Option<JournalEntry>,
    /// The rule created with `keepAdding`.
    pub rule: Option<AutoAddRule>,
}

pub fn kind_label(kind: &str) -> &'static str {
    match kind {
        "source" => "sources",
        "note" => "notes",
        "canvas" => "canvases",
        "person" => "people",
        "venue" => "journals",
        "topic" => "topics",
        "tag" => "tags",
        "collection" => "collections",
        "file" => "files",
        _ => "items",
    }
}

fn token(field: &str, op: &str, value: &str, label: &str, scope: &str) -> QueryFilter {
    QueryFilter { field: field.into(), op: op.into(), value: value.into(), label: label.into(), scope: Some(scope.into()), ..Default::default() }
}
fn as_filter(token: &QueryFilter) -> Filter {
    Filter {
        field: token.field.clone(),
        op: Some(token.op.clone()).filter(|op| !op.is_empty()),
        value: token.value.clone(),
        key: token.key.clone(),
        negate: token.negate,
        any: token.any.iter().map(as_filter).collect(),
        value_type: token.value_type.clone(),
    }
}

/// Ids of the items of `kind` that match `filters` (sources only), at most `ADD_LIMIT`.
pub(crate) fn matching_items(db: &rusqlite::Connection, kind: &str, filters: &[Filter]) -> Result<Vec<String>> {
    if !ADDABLE_KINDS.contains(&kind) {
        return Err(format!("Cannot add {kind} items in bulk"));
    }
    if kind != "source" && !filters.is_empty() {
        return Err("Only sources can be narrowed by filters".into());
    }
    let limit = ADD_LIMIT as i64;
    let (sql, values) = match kind {
        "source" => {
            let (clause, values) = crate::where_clause(&ListQuery { filters: filters.to_vec(), ..Default::default() });
            (format!("SELECT s.id FROM sources s {clause} ORDER BY s.added_at, s.id LIMIT {limit}"), values)
        }
        "note" => (format!("SELECT id FROM notes ORDER BY created_at, id LIMIT {limit}"), vec![]),
        "canvas" => (format!("SELECT id FROM canvases ORDER BY id LIMIT {limit}"), vec![]),
        "person" => (format!("SELECT id FROM people ORDER BY name, id LIMIT {limit}"), vec![]),
        "venue" => (format!("SELECT id FROM venues ORDER BY name, id LIMIT {limit}"), vec![]),
        "topic" => (format!("SELECT id FROM topics ORDER BY name, id LIMIT {limit}"), vec![]),
        "collection" => (format!("SELECT id FROM collections ORDER BY position, name, id LIMIT {limit}"), vec![]),
        "file" => (format!("SELECT id FROM linked_files WHERE missing_at IS NULL ORDER BY id LIMIT {limit}"), vec![]),
        "tag" => (format!("SELECT DISTINCT t.value FROM sources s, json_each(s.tags) t WHERE s.trashed_at IS NULL AND t.type='text' ORDER BY t.value LIMIT {limit}"), vec![]),
        _ => unreachable!(),
    };
    let mut statement = db.prepare(&sql).map_err(e)?;
    let ids = statement.query_map(params_from_iter(values.iter()), |r| r.get::<_, String>(0)).map_err(e)?
        .collect::<std::result::Result<Vec<_>, _>>().map_err(e)?;
    Ok(ids)
}

fn rule_from_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<AutoAddRule> {
    let filters: String = r.get(3)?;
    Ok(AutoAddRule {
        id: r.get(0)?,
        database_id: r.get(1)?,
        kind: r.get(2)?,
        filters: serde_json::from_str(&filters).unwrap_or_default(),
        label: r.get(4)?,
        created_at: r.get(5)?,
    })
}

impl Store {
    /// What adding `item` to a database can mean: it alone, all of its kind, or a subset
    /// narrowed by one of its properties. Counts are of matching items, present or not.
    pub fn database_add_choices(&self, database_id: &str, item: &ItemRef) -> Result<AddChoices> {
        let db = self.read()?;
        let kind = item.kind.as_str();
        let present: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM db_rows WHERE database_id=?1 AND subject_kind=?2 AND subject_id=?3)", params![database_id, kind, item.id], |r| r.get(0)).map_err(e)?;
        let count = |filters: &[QueryFilter]| -> Result<usize> {
            Ok(matching_items(&db, kind, &filters.iter().map(as_filter).collect::<Vec<_>>())?.len())
        };
        let label = kind_label(kind);
        let all = AddChoice { id: "all".into(), label: format!("All {label}"), kind: kind.into(), filters: vec![], count: count(&[])? };
        let mut subsets = Vec::new();
        if kind == "source" {
            drop(db);
            let source = self.source(&item.id)?.ok_or("Unknown source")?;
            let db = self.read()?;
            let mut candidates: Vec<(&str, String, QueryFilter)> = Vec::new();
            let container = source.field("containerTitle").unwrap_or("").trim().to_string();
            if let Some(venue) = source.field("venueId").filter(|v| !v.is_empty()) {
                let name: Option<String> = db.query_row("SELECT name FROM venues WHERE id=?", [venue], |r| r.get(0)).optional().map_err(e)?;
                let name = name.unwrap_or_else(|| container.clone());
                candidates.push(("venue", format!("From {name}"), token("venue", "is", venue, &name, "Journal")));
            } else if !container.is_empty() {
                candidates.push(("venue", format!("From {container}"), token("container", "is", &container, &container, "Journal")));
            }
            let people: Vec<(String, String)> = {
                let mut statement = db.prepare("SELECT p.id, p.name FROM source_people sp JOIN people p ON p.id = sp.person_id WHERE sp.source_id = ? ORDER BY sp.rowid LIMIT 3").map_err(e)?;
                statement.query_map([&item.id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?.collect::<std::result::Result<_, _>>().map_err(e)?
            };
            if people.is_empty() {
                for creator in source.creators.iter().take(3) {
                    let name = creator.display();
                    if !name.trim().is_empty() {
                        candidates.push(("person", format!("By {name}"), token("creator", "is", &name, &name, "Author")));
                    }
                }
            }
            for (id, name) in people {
                candidates.push(("person", format!("By {name}"), token("person", "is", &id, &name, "Author")));
            }
            for tag in source.tags.iter().take(4) {
                candidates.push(("tag", format!("Tagged {tag}"), token("tag", "is", tag, tag, "Tag")));
            }
            for collection in source.collections.iter().take(3) {
                let name: Option<String> = db.query_row("SELECT name FROM collections WHERE id=?", [collection], |r| r.get(0)).optional().map_err(e)?;
                if let Some(name) = name {
                    candidates.push(("collection", format!("In {name}"), token("collection", "is", collection, &name, "Collection")));
                }
            }
            if let Some(item_type) = source.field("itemType").filter(|t| !t.is_empty()) {
                let shown = item_type.replace('-', " ");
                candidates.push(("itemType", format!("Every {shown}"), token("itemType", "is", item_type, &shown, "Type")));
            }
            if let Some(year) = source.fields.get("year").and_then(Json::as_i64) {
                candidates.push(("year", format!("From {year}"), token("year", "is", &year.to_string(), &year.to_string(), "Year")));
            }
            for (id, label, filter) in candidates {
                let filters = vec![filter];
                let n = matching_items(&db, kind, &filters.iter().map(as_filter).collect::<Vec<_>>())?.len();
                subsets.push(AddChoice { id: id.into(), label, kind: kind.into(), filters, count: n });
            }
        }
        Ok(AddChoices { kind: kind.into(), kind_label: label.into(), all, subsets, present })
    }

    /// Add a row for every item of `kind` matching `filters` that is not yet in the database,
    /// as one undoable step. `keep_adding` also saves the choice as an auto-add rule.
    pub fn database_add_matching(&self, database_id: &str, kind: &str, filters: &[Filter], keep_adding: Option<&str>) -> Result<AddMatchingResult> {
        let (ids, revision) = {
            let db = self.read()?;
            let revision: i64 = db.query_row("SELECT revision FROM db_databases WHERE id=?", [database_id], |r| r.get(0)).optional().map_err(e)?.ok_or("Unknown database")?;
            (matching_items(&db, kind, filters)?, revision)
        };
        let (added, revision, entry) = self.add_subject_rows(database_id, kind, &ids, revision)?;
        let rule = match keep_adding {
            Some(label) => Some(self.database_add_auto_add_rule(database_id, kind, filters, label)?),
            None => None,
        };
        Ok(AddMatchingResult { matched: ids.len(), added, revision, entry, rule })
    }

    /// Bound rows for the items not yet present, after the last top-level row.
    fn add_subject_rows(&self, database_id: &str, kind: &str, ids: &[String], revision: i64) -> Result<(Vec<String>, i64, Option<JournalEntry>)> {
        let (missing, mut rank) = {
            let db = self.read()?;
            let mut statement = db.prepare("SELECT subject_id FROM db_rows WHERE database_id=?1 AND subject_kind=?2").map_err(e)?;
            let present: HashSet<String> = statement.query_map(params![database_id, kind], |r| r.get(0)).map_err(e)?.collect::<std::result::Result<_, _>>().map_err(e)?;
            let last: Option<String> = db.query_row("SELECT max(rank) FROM db_rows WHERE database_id=? AND parent_id IS NULL", [database_id], |r| r.get(0)).map_err(e)?;
            let mut seen = HashSet::new();
            let missing: Vec<String> = ids.iter().filter(|id| !present.contains(*id) && seen.insert((*id).clone())).cloned().collect();
            (missing, last)
        };
        if missing.is_empty() {
            return Ok((Vec::new(), revision, None));
        }
        let mut ops = Vec::with_capacity(missing.len());
        let mut added = Vec::with_capacity(missing.len());
        for id in &missing {
            let next = rank_between(rank.as_deref(), None)?;
            let row_id = new_id();
            ops.push(DatabaseOp::AddRow { row_id: Some(row_id.clone()), rank: next.clone(), subject: Some(ItemRef::new(kind, id, None)), cells: Map::new(), body: String::new(), parent_id: None });
            added.push(row_id);
            rank = Some(next);
        }
        let result = self.apply_database_ops(database_id, revision, &ops)?;
        Ok((added, result.revision, result.entry))
    }

    pub fn database_auto_add_rules(&self, database_id: &str) -> Result<Vec<AutoAddRule>> {
        let db = self.read()?;
        let mut statement = db.prepare("SELECT id,database_id,kind,filters,label,created_at FROM db_auto_add WHERE database_id=? ORDER BY created_at, id").map_err(e)?;
        let rules = statement.query_map([database_id], rule_from_row).map_err(e)?.collect::<std::result::Result<Vec<_>, _>>().map_err(e)?;
        Ok(rules)
    }

    /// Databases that have at least one rule.
    pub fn databases_with_auto_add(&self) -> Result<Vec<String>> {
        let db = self.read()?;
        let mut statement = db.prepare("SELECT DISTINCT database_id FROM db_auto_add ORDER BY database_id").map_err(e)?;
        let ids = statement.query_map([], |r| r.get(0)).map_err(e)?.collect::<std::result::Result<Vec<_>, _>>().map_err(e)?;
        Ok(ids)
    }

    /// Save a rule. Items matching now count as considered: the rule adds only later ones.
    pub fn database_add_auto_add_rule(&self, database_id: &str, kind: &str, filters: &[Filter], label: &str) -> Result<AutoAddRule> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM db_databases WHERE id=?)", [database_id], |r| r.get(0)).map_err(e)?;
        if !exists {
            return Err("Unknown database".into());
        }
        let current = matching_items(&tx, kind, filters)?;
        let rule = AutoAddRule {
            id: new_id(),
            database_id: database_id.into(),
            kind: kind.into(),
            filters: filters.to_vec(),
            label: if label.trim().is_empty() { format!("New {}", kind_label(kind)) } else { label.trim().into() },
            created_at: now_ms(),
        };
        tx.execute("INSERT INTO db_auto_add(id,database_id,kind,filters,label,created_at) VALUES (?1,?2,?3,?4,?5,?6)",
            params![rule.id, rule.database_id, rule.kind, serde_json::to_string(&rule.filters).map_err(e)?, rule.label, rule.created_at]).map_err(e)?;
        let mut seen = tx.prepare("INSERT OR IGNORE INTO db_auto_add_seen(rule_id,item_id) VALUES (?1,?2)").map_err(e)?;
        for id in &current {
            seen.execute(params![rule.id, id]).map_err(e)?;
        }
        drop(seen);
        tx.commit().map_err(e)?;
        drop(db);
        crate::automations::Automations(self).add_auto_add(&rule)?;
        Ok(rule)
    }

    /// Remove a rule; rows it added stay. Returns whether it existed.
    pub fn database_remove_auto_add_rule(&self, database_id: &str, rule_id: &str) -> Result<bool> {
        let db = self.db()?;
        let n = db.execute("DELETE FROM db_auto_add WHERE id=?1 AND database_id=?2", params![rule_id, database_id]).map_err(e)?;
        drop(db);
        if n > 0 {
            crate::automations::Automations(self).remove_auto_add(rule_id)?;
        }
        Ok(n > 0)
    }

    /// Run a database's rules: each new matching item gets one row, once. Returns the
    /// apply result when rows were added.
    pub fn database_run_auto_add(&self, database_id: &str) -> Result<Option<AddMatchingResult>> {
        self.run_auto_add_rules(database_id, None)
    }

    /// Run one rule of a database (its automation's step). Nothing happens when the rule is gone.
    pub fn database_run_auto_add_rule(&self, database_id: &str, rule_id: &str) -> Result<Option<AddMatchingResult>> {
        self.run_auto_add_rules(database_id, Some(rule_id))
    }

    fn run_auto_add_rules(&self, database_id: &str, only: Option<&str>) -> Result<Option<AddMatchingResult>> {
        let rules = self.database_auto_add_rules(database_id)?;
        let mut last: Option<AddMatchingResult> = None;
        for rule in rules.into_iter().filter(|r| only.is_none_or(|id| r.id == id)) {
            crate::priority::yield_if_needed();
            let (fresh, revision) = {
                let db = self.read()?;
                let Some(revision) = db.query_row("SELECT revision FROM db_databases WHERE id=?", [database_id], |r| r.get::<_, i64>(0)).optional().map_err(e)? else { return Ok(last) };
                let ids = matching_items(&db, &rule.kind, &rule.filters)?;
                let mut statement = db.prepare("SELECT item_id FROM db_auto_add_seen WHERE rule_id=?").map_err(e)?;
                let seen: HashSet<String> = statement.query_map([&rule.id], |r| r.get(0)).map_err(e)?.collect::<std::result::Result<_, _>>().map_err(e)?;
                (ids.into_iter().filter(|id| !seen.contains(id)).collect::<Vec<_>>(), revision)
            };
            if fresh.is_empty() {
                continue;
            }
            let (added, revision, entry) = self.add_subject_rows(database_id, &rule.kind, &fresh, revision)?;
            {
                let db = self.db()?;
                let tx = db.unchecked_transaction().map_err(e)?;
                let still: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM db_auto_add WHERE id=?)", [&rule.id], |r| r.get(0)).map_err(e)?;
                if still {
                    let mut seen = tx.prepare("INSERT OR IGNORE INTO db_auto_add_seen(rule_id,item_id) VALUES (?1,?2)").map_err(e)?;
                    for id in &fresh {
                        seen.execute(params![rule.id, id]).map_err(e)?;
                    }
                }
                tx.commit().map_err(e)?;
            }
            if !added.is_empty() {
                let mut all = last.take().map(|r| r.added).unwrap_or_default();
                all.extend(added);
                last = Some(AddMatchingResult { matched: fresh.len(), added: all, revision, entry, rule: None });
            }
        }
        Ok(last)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn setup() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let schema: Schema = serde_json::from_value(json!({"columns":[{"id":"title","name":"Title","type":"title","config":{}}],"titleColumn":"title","views":[]})).unwrap();
        store.create_database("db", &schema).unwrap();
        (dir, store)
    }
    fn source(store: &Store, title: &str, journal: &str, tags: &[&str]) -> String {
        store.insert_source(serde_json::from_value(json!({"kind":"reference","title":title,"containerTitle":journal,"tags":tags,"creators":[{"family":"Okafor","given":"Ada"}]})).unwrap()).unwrap().id
    }
    fn subjects(store: &Store) -> Vec<String> {
        let db = store.read().unwrap();
        let mut statement = db.prepare("SELECT subject_id FROM db_rows WHERE database_id='db' ORDER BY rank").unwrap();
        statement.query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect()
    }

    #[test]
    fn choices_prefill_filters_from_the_items_properties_with_counts() {
        let (_dir, store) = setup();
        let a = source(&store, "Alpha", "The Lancet", &["malaria"]);
        source(&store, "Beta", "The Lancet", &[]);
        source(&store, "Gamma", "Nature", &["malaria"]);
        let choices = store.database_add_choices("db", &ItemRef::new("source", &a, None)).unwrap();
        assert_eq!(choices.all.count, 3);
        assert!(!choices.present);
        let journal = choices.subsets.iter().find(|c| c.id == "venue").unwrap();
        assert_eq!(journal.label, "From The Lancet");
        assert_eq!(journal.count, 2);
        let tag = choices.subsets.iter().find(|c| c.id == "tag").unwrap();
        assert_eq!((tag.count, tag.filters[0].field.as_str()), (2, "tag"));
        assert!(choices.subsets.iter().any(|c| c.id == "person" && c.count == 3));
    }

    #[test]
    fn add_matching_adds_each_missing_item_once_in_one_step() {
        let (_dir, store) = setup();
        let a = source(&store, "Alpha", "The Lancet", &[]);
        let b = source(&store, "Beta", "The Lancet", &[]);
        source(&store, "Gamma", "Nature", &[]);
        let lancet = vec![Filter { field: "container".into(), op: Some("is".into()), value: "The Lancet".into(), ..Default::default() }];
        let first = store.database_add_matching("db", "source", &lancet, None).unwrap();
        assert_eq!((first.matched, first.added.len()), (2, 2));
        assert!(first.entry.is_some() || first.revision > 1);
        let again = store.database_add_matching("db", "source", &lancet, None).unwrap();
        assert_eq!((again.matched, again.added.len()), (2, 0), "idempotent");
        assert_eq!(subjects(&store), vec![a, b]);
        let everything = store.database_add_matching("db", "source", &[], None).unwrap();
        assert_eq!(everything.added.len(), 1);
        assert!(store.database_add_matching("db", "person", &lancet, None).is_err(), "only sources take filters");
    }

    #[test]
    fn rules_add_only_new_matches_once_and_stop_when_removed() {
        let (_dir, store) = setup();
        let old = source(&store, "Old", "The Lancet", &["malaria"]);
        let tagged = vec![Filter { field: "tag".into(), op: Some("is".into()), value: "malaria".into(), ..Default::default() }];
        let result = store.database_add_matching("db", "source", &tagged, Some("Malaria sources")).unwrap();
        assert_eq!(result.added.len(), 1);
        let rule = result.rule.unwrap();
        assert_eq!(store.database_auto_add_rules("db").unwrap(), vec![rule.clone()]);
        assert_eq!(store.databases_with_auto_add().unwrap(), vec!["db".to_string()]);
        // Nothing new: nothing happens.
        assert!(store.database_run_auto_add("db").unwrap().is_none());
        let fresh = source(&store, "Fresh", "Nature", &["malaria"]);
        source(&store, "Other", "Nature", &["dengue"]);
        let ran = store.database_run_auto_add("db").unwrap().unwrap();
        assert_eq!(ran.added.len(), 1);
        assert_eq!(subjects(&store), vec![old.clone(), fresh.clone()]);
        // Idempotent, and a row the user deleted is not added back.
        assert!(store.database_run_auto_add("db").unwrap().is_none());
        let row: String = store.read().unwrap().query_row("SELECT id FROM db_rows WHERE subject_id=?", [&fresh], |r| r.get(0)).unwrap();
        let revision = store.database("db").unwrap().unwrap().revision;
        store.apply_database_ops("db", revision, &[DatabaseOp::DeleteRow { row_id: row }]).unwrap();
        assert!(store.database_run_auto_add("db").unwrap().is_none());
        // Removed: later matches stay out, earlier rows stay in.
        assert!(store.database_remove_auto_add_rule("db", &rule.id).unwrap());
        assert!(!store.database_remove_auto_add_rule("db", &rule.id).unwrap());
        source(&store, "Later", "Nature", &["malaria"]);
        assert!(store.database_run_auto_add("db").unwrap().is_none());
        assert_eq!(subjects(&store), vec![old]);
        assert!(store.databases_with_auto_add().unwrap().is_empty());
    }

    #[test]
    fn each_rule_is_an_automation_on_library_changes_that_runs_only_it() {
        use crate::automations::{AUTO_ADD, Automations, fact};
        let (_dir, store) = setup();
        let tagged = |tag: &str| vec![Filter { field: "tag".into(), op: Some("is".into()), value: tag.into(), ..Default::default() }];
        let malaria = store.database_add_auto_add_rule("db", "source", &tagged("malaria"), "Malaria").unwrap();
        let dengue = store.database_add_auto_add_rule("db", "source", &tagged("dengue"), "Dengue").unwrap();
        let automations = Automations(&store);
        let mine: Vec<_> = automations.list().unwrap().into_iter().filter(|a| a.id.starts_with(AUTO_ADD)).collect();
        assert_eq!(mine.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), vec!["Dengue", "Malaria"]);
        let calls = automations.on_event(&fact("library.changed", json!({}))).unwrap();
        assert_eq!(calls.len(), 2);
        assert_eq!(automations.on_event(&fact("note.saved", json!({}))).unwrap().len(), 2);
        assert!(automations.on_event(&fact("action.changed", json!({}))).unwrap().is_empty(), "its own runs do not run it again");
        assert!(calls.iter().all(|c| c.action == "database.autoAdd.run" && c.params["databaseId"] == "db"));
        // The step runs only its rule.
        let fresh = source(&store, "Fresh", "Nature", &["malaria", "dengue"]);
        let step = calls.iter().find(|c| c.params["ruleId"] == malaria.id.as_str()).unwrap();
        let ran = store.database_run_auto_add_rule("db", step.params["ruleId"].as_str().unwrap()).unwrap().unwrap();
        assert_eq!((ran.added.len(), subjects(&store)), (1, vec![fresh]));
        assert!(store.database_run_auto_add_rule("db", &dengue.id).unwrap().is_none(), "already a row: dengue adds nothing");
        // Removing the rule removes its automation; deleting the automation ends the rule.
        assert!(store.database_remove_auto_add_rule("db", &malaria.id).unwrap());
        automations.delete(&format!("{AUTO_ADD}{}", dengue.id)).unwrap();
        assert!(store.database_auto_add_rules("db").unwrap().is_empty());
        assert!(!automations.list().unwrap().iter().any(|a| a.id.starts_with(AUTO_ADD)));
        // A rule saved before rules were automations is adopted once.
        store.db().unwrap().execute("INSERT INTO db_auto_add(id,database_id,kind,filters,label,created_at) VALUES ('old','db','note','[]','Old notes',1)", []).unwrap();
        assert_eq!(automations.adopt_auto_add().unwrap(), 1);
        assert_eq!(automations.adopt_auto_add().unwrap(), 0);
        assert!(automations.list().unwrap().iter().any(|a| a.id == format!("{AUTO_ADD}old")));
    }

    #[test]
    fn rules_for_other_kinds_add_all_new_items_of_the_kind() {
        let (_dir, store) = setup();
        source(&store, "One", "J", &["alpha"]);
        let rule = store.database_add_auto_add_rule("db", "tag", &[], "").unwrap();
        assert_eq!(rule.label, "New tags");
        source(&store, "Two", "J", &["beta", "alpha"]);
        let ran = store.database_run_auto_add("db").unwrap().unwrap();
        assert_eq!(ran.added.len(), 1);
        assert_eq!(subjects(&store), vec!["beta".to_string()]);
    }
}
