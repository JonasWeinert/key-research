// Metadata rules (org.key.rules): "where these filters match, set / replace / rewrite this
// field". A rule is a plugin record of org.key.rules; while that plugin's data is active, the
// store runs the rules on every source it creates (imports, the clipper, feeds, chapters), on
// the fields a merge or a metadata update writes, and, through `Rules::apply`, on the sources
// already in the library (one journaled operation after a pinned checkpoint).
//
// A rule-written field's origin is `{"kind":"rule","rule":<id>}` in `source_field_origins`;
// its `previous` is the value from before the first rule, kept once (a later rule leaves it).
use crate::filters::{Filter, condition};
use crate::journal::{JournalEntry, Operation};
use crate::plugin_data::{Declaration, NoUpgrader, PluginId, RecordWrite};
use crate::{DERIVED_FIELDS, Result, Store, TEXT_FIELDS, e, now_ms, patch_source_row, refresh_fts, sync_graph};
use rusqlite::{Connection, OptionalExtension, params, params_from_iter, types::Value};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json, json};

pub const RULES_PLUGIN: &str = "org.key.rules";
pub const RULES_COLLECTION: &str = "rules";
/// Journal and series abbreviations: the person's list and pairs learned from the library.
pub const ABBREVIATIONS: &str = "abbreviations";
/// The kinds of abbreviation: a journal's (`containerShort`) and a series' (`tex.shortseries`).
pub const ABBREVIATION_KINDS: &[&str] = &["journal", "series"];

/// A full name and its short form.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Abbreviation {
    #[serde(default)]
    pub id: String,
    pub kind: String,
    pub full: String,
    pub short: String,
    /// Learned from the library; an entry the person added or edited is not, and wins.
    #[serde(default)]
    pub learned: bool,
}

/// How a name is matched: case, punctuation and spacing ignored.
fn fold(name: &str) -> String {
    name.chars().map(|c| if c.is_alphanumeric() { c.to_lowercase().next().unwrap_or(c) } else { ' ' }).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The record id of a kind and full name (one entry per name).
pub fn abbreviation_id(kind: &str, full: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(format!("{kind}\n{}", fold(full)).as_bytes());
    digest[..12].iter().map(|b| format!("{b:02x}")).collect()
}

/// `tex.<field>: value` lines in a source's Extra (Better BibTeX's), as (field, value).
pub fn tex_lines(extra: &str) -> Vec<(String, String)> {
    extra
        .lines()
        .filter_map(|line| {
            let (key, value) = line.trim().strip_prefix("tex.")?.split_once(':')?;
            let (key, value) = (key.trim(), value.trim());
            (!key.is_empty() && !value.is_empty() && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')).then(|| (key.to_ascii_lowercase(), value.to_string()))
        })
        .collect()
}

/// The short form of a journal or series name, while org.key.rules' data is active.
pub(crate) fn lookup(db: &Connection, kind: &str, full: &str) -> Result<Option<String>> {
    if full.trim().is_empty() {
        return Ok(None);
    }
    let mut statement = db
        .prepare_cached(
            "SELECT json_extract(r.data, '$.short') FROM plugin_records r JOIN plugin_data_plugins p ON p.plugin_id = r.plugin_id
             WHERE r.plugin_id = ?1 AND r.collection = ?2 AND r.id = ?3 AND p.state = 'active'",
        )
        .map_err(e)?;
    let short: Option<Option<String>> = statement.query_row(params![RULES_PLUGIN, ABBREVIATIONS, abbreviation_id(kind, full)], |r| r.get(0)).optional().map_err(e)?;
    Ok(short.flatten().filter(|s| !s.trim().is_empty()))
}

/// What a rule does to its field.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Change {
    /// The field becomes `value` (empty: cleared).
    Set { value: String },
    /// A field whose whole value is `from` (ignoring case and outer spaces) becomes `to`.
    Replace { from: String, to: String },
    /// Every match of `pattern` is replaced (`$1` names a group).
    Regex { pattern: String, replacement: String },
}

impl Change {
    /// The new value of a field that is `current` now, `None` when the rule leaves it.
    pub fn apply(&self, current: &str) -> Result<Option<String>> {
        let next = match self {
            Change::Set { value } => value.trim().to_string(),
            Change::Replace { from, to } => {
                if !current.trim().eq_ignore_ascii_case(from.trim()) {
                    return Ok(None);
                }
                to.trim().to_string()
            }
            Change::Regex { pattern, replacement } => regex::Regex::new(pattern).map_err(|err| format!("The pattern is not valid: {err}"))?.replace_all(current, replacement.as_str()).into_owned(),
        };
        Ok((next != current).then_some(next))
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default = "yes")]
    pub enabled: bool,
    /// The filters a source must match (the search field's tokens); none: every source.
    #[serde(default, rename = "match")]
    pub filters: Vec<Filter>,
    /// The text field it writes (`containerTitle`, `publisher` …).
    pub field: String,
    #[serde(flatten)]
    pub change: Change,
    /// Rules run in this order (then by id).
    #[serde(default)]
    pub order: i64,
}
fn yes() -> bool {
    true
}

/// A source a rule would change, before and after.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub id: String,
    pub title: String,
    pub before: Option<String>,
    pub after: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Previewed {
    /// Sources the rule would change (all of them, `changes` lists the first ones).
    pub count: usize,
    pub changes: Vec<Preview>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    pub checkpoint: JournalEntry,
    pub operation: Operation,
}

fn column(field: &str) -> Option<&'static str> {
    TEXT_FIELDS.iter().find(|(name, _)| *name == field && !DERIVED_FIELDS.contains(name)).map(|(_, column)| *column)
}

/// Checks a rule before it is saved.
pub fn validate(rule: &Rule) -> Result<()> {
    if column(&rule.field).is_none() {
        return Err(format!("Rules can't write {}", rule.field));
    }
    if rule.filters.iter().any(|f| condition(f).is_none()) {
        return Err("A filter of the rule is not one the library knows".into());
    }
    rule.change.apply("").map(|_| ())
}

/// The enabled rules, in order, while org.key.rules' data is active.
fn load(db: &Connection) -> Result<Vec<Rule>> {
    let mut statement = db
        .prepare_cached(
            "SELECT r.id, r.data FROM plugin_records r JOIN plugin_data_plugins p ON p.plugin_id = r.plugin_id
             WHERE r.plugin_id = ?1 AND r.collection = ?2 AND p.state = 'active' ORDER BY coalesce(json_extract(r.data, '$.order'), 0), r.id",
        )
        .map_err(e)?;
    let rows = statement.query_map(params![RULES_PLUGIN, RULES_COLLECTION], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(e)?;
    let mut rules = Vec::new();
    for row in rows {
        let (id, data) = row.map_err(e)?;
        if let Ok(rule) = serde_json::from_str::<Rule>(&data) {
            rules.push(Rule { id, ..rule });
        }
    }
    Ok(rules.into_iter().filter(|r| r.enabled).collect())
}

/// Whether source `id` matches every filter.
pub(crate) fn matches(db: &Connection, id: &str, filters: &[Filter]) -> Result<bool> {
    let mut sql = String::from("SELECT 1 FROM sources s WHERE s.id = ?");
    let mut values = vec![Value::Text(id.into())];
    for filter in filters {
        let Some((condition, more)) = condition(filter) else { return Ok(false) };
        sql.push_str(" AND ");
        sql.push_str(&condition);
        values.extend(more);
    }
    Ok(db.query_row(&sql, params_from_iter(values.iter()), |_| Ok(())).optional().map_err(e)?.is_some())
}

fn current(db: &Connection, id: &str, column: &str) -> Result<Option<String>> {
    db.query_row(&format!("SELECT {column} FROM sources WHERE id = ?"), [id], |r| r.get::<_, Option<String>>(0)).optional().map_err(e).map(Option::flatten)
}

/// Runs the rules on source `id` (only those writing `fields`, and only `chosen` ones, when
/// given) and records their origins. Answers the fields they wrote with their new values; the
/// caller syncs the graph and the search row as for any patch.
pub(crate) fn run(db: &Connection, id: &str, fields: Option<&[String]>, chosen: Option<&[String]>) -> Result<Map<String, Json>> {
    let active = db
        .prepare_cached("SELECT 1 FROM plugin_data_plugins WHERE plugin_id = ?1 AND state = 'active'")
        .map_err(e)?
        .query_row([RULES_PLUGIN], |_| Ok(()))
        .optional()
        .map_err(e)?
        .is_some();
    if !active {
        return Ok(Map::new());
    }
    let rules = load(db)?;
    let mut written = Map::new();
    let mut origins: Vec<(String, String, Json)> = Vec::new();
    let now = now_ms();
    for rule in rules.iter().filter(|r| fields.is_none_or(|f| f.contains(&r.field)) && chosen.is_none_or(|c| c.contains(&r.id))) {
        let Some(column) = column(&rule.field) else { continue };
        if !matches(db, id, &rule.filters)? {
            continue;
        }
        let before = current(db, id, column)?;
        let Ok(Some(next)) = rule.change.apply(before.as_deref().unwrap_or("")) else { continue };
        let value = if next.is_empty() { Json::Null } else { Json::String(next) };
        let mut patch = Map::new();
        patch.insert(rule.field.clone(), value.clone());
        patch_source_row(db, id, &patch, now)?;
        written.insert(rule.field.clone(), value);
        match origins.iter_mut().find(|(field, _, _)| *field == rule.field) {
            Some(origin) => origin.1 = rule.id.clone(),
            None => origins.push((rule.field.clone(), rule.id.clone(), before.map_or(Json::Null, Json::String))),
        }
    }
    // A new or merged source's empty journal abbreviation, from the list or what was learned.
    if chosen.is_none() && fields.is_none_or(|f| f.iter().any(|k| k == "containerTitle" || k == "containerShort")) && current(db, id, "container_short")?.is_none_or(|s| s.trim().is_empty()) {
        if let Some(short) = lookup(db, "journal", &current(db, id, "container_title")?.unwrap_or_default())? {
            let mut patch = Map::new();
            patch.insert("containerShort".into(), Json::String(short.clone()));
            patch_source_row(db, id, &patch, now)?;
            written.insert("containerShort".into(), Json::String(short));
            origins.push(("containerShort".into(), ABBREVIATIONS.into(), Json::Null));
        }
    }
    for (field, rule, before) in origins {
        db.execute(
            "INSERT INTO source_field_origins(source_id, field, origin, at, previous) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(source_id, field) DO UPDATE SET origin = excluded.origin, at = excluded.at,
               previous = CASE WHEN json_extract(source_field_origins.origin, '$.kind') = 'rule' THEN source_field_origins.previous ELSE excluded.previous END",
            params![id, field, json!({"kind": "rule", "rule": rule}).to_string(), now, (!before.is_null()).then(|| before.to_string())],
        )
        .map_err(e)?;
    }
    Ok(written)
}

/// The workspace's rules (org.key.rules' records).
pub struct Rules<'a>(pub &'a Store);

impl Store {
    /// The short form of a journal (`kind` journal) or series name, from org.key.rules' list.
    pub fn abbreviation(&self, kind: &str, full: &str) -> Result<Option<String>> {
        lookup(&*self.read()?, kind, full)
    }
}

impl Rules<'_> {
    fn plugin() -> PluginId {
        PluginId::new(RULES_PLUGIN).expect("the rules plugin's id")
    }

    /// org.key.rules' `data` section (its manifest says the same).
    pub fn declaration() -> Declaration {
        serde_json::from_value(json!({ "version": 1, "collections": [
            { "name": RULES_COLLECTION, "scope": "plugin", "schema": { "type": "object", "required": ["field", "op"] } },
            { "name": ABBREVIATIONS, "scope": "plugin", "schema": { "type": "object", "required": ["kind", "full", "short"] } }
        ] }))
        .expect("the rules declaration")
    }

    fn ensure(&self) -> Result<()> {
        let current = self.0.plugin_data_declaration(&Self::plugin())?;
        if current.as_ref().is_none_or(|(state, d)| state != "active" || *d != Self::declaration()) {
            self.0.declare_plugin_data(&Self::plugin(), &Self::declaration())?;
        }
        Ok(())
    }

    /// Every rule, enabled or not, in order.
    pub fn list(&self) -> Result<Vec<Rule>> {
        self.ensure()?;
        let mut out = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let page = self.0.list_plugin_records(&Self::plugin(), RULES_COLLECTION, None, Some(200), cursor.as_deref(), &NoUpgrader)?;
            out.extend(page.records.into_iter().filter_map(|r| serde_json::from_value::<Rule>(r.data).ok().map(|rule| Rule { id: r.id, ..rule })));
            match page.cursor {
                Some(next) => cursor = Some(next),
                None => break,
            }
        }
        out.sort_by(|a, b| (a.order, &a.id).cmp(&(b.order, &b.id)));
        Ok(out)
    }

    /// Adds a rule (no id) or replaces one; undoable.
    pub fn save(&self, rule: &Rule) -> Result<Rule> {
        validate(rule)?;
        self.ensure()?;
        let mut data = serde_json::to_value(rule).map_err(e)?;
        data.as_object_mut().map(|d| d.remove("id"));
        let id = Some(rule.id.clone()).filter(|id| !id.is_empty());
        let write = RecordWrite { collection: RULES_COLLECTION.into(), id, item: None, data, expected_revision: None };
        let (id, _) = self.0.put_plugin_record(&Self::plugin(), &write, true)?;
        Ok(Rule { id, ..rule.clone() })
    }

    pub fn delete(&self, id: &str) -> Result<bool> {
        self.ensure()?;
        self.0.delete_plugin_record(&Self::plugin(), RULES_COLLECTION, id, None, true)
    }

    /// Every abbreviation, the person's and the learned ones, by kind and name.
    pub fn abbreviations(&self) -> Result<Vec<Abbreviation>> {
        self.ensure()?;
        let mut out = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let page = self.0.list_plugin_records(&Self::plugin(), ABBREVIATIONS, None, Some(500), cursor.as_deref(), &NoUpgrader)?;
            out.extend(page.records.into_iter().filter_map(|r| serde_json::from_value::<Abbreviation>(r.data).ok().map(|a| Abbreviation { id: r.id, ..a })));
            match page.cursor {
                Some(next) => cursor = Some(next),
                None => break,
            }
        }
        out.sort_by(|a, b| (&a.kind, fold(&a.full)).cmp(&(&b.kind, fold(&b.full))));
        Ok(out)
    }

    /// Adds or replaces the person's abbreviation of a name (it wins over a learned one); undoable.
    pub fn save_abbreviation(&self, kind: &str, full: &str, short: &str) -> Result<Abbreviation> {
        if !ABBREVIATION_KINDS.contains(&kind) {
            return Err(format!("Unknown kind of abbreviation: {kind}"));
        }
        let (full, short) = (full.trim(), short.trim());
        if fold(full).is_empty() || short.is_empty() {
            return Err("An abbreviation needs a name and its short form".into());
        }
        self.ensure()?;
        let abbreviation = Abbreviation { id: abbreviation_id(kind, full), kind: kind.into(), full: full.into(), short: short.into(), learned: false };
        self.put_abbreviations(std::slice::from_ref(&abbreviation))?;
        Ok(abbreviation)
    }

    fn put_abbreviations(&self, list: &[Abbreviation]) -> Result<()> {
        let writes: Vec<RecordWrite> = list
            .iter()
            .map(|a| RecordWrite { collection: ABBREVIATIONS.into(), id: Some(a.id.clone()), item: None, data: json!({"kind": a.kind, "full": a.full, "short": a.short, "learned": a.learned}), expected_revision: None })
            .collect();
        for chunk in writes.chunks(500) {
            self.0.put_plugin_records(&Self::plugin(), chunk, true)?;
        }
        Ok(())
    }

    pub fn delete_abbreviation(&self, id: &str) -> Result<bool> {
        self.ensure()?;
        self.0.delete_plugin_record(&Self::plugin(), ABBREVIATIONS, id, None, true)
    }

    /// Learns abbreviations from the library: each journal's most used short form
    /// (`containerTitle` with `containerShort`) and each series' `tex.shortseries` in Extra.
    /// The person's own entries stay as they are. Answers the entries added or changed.
    pub fn learn(&self) -> Result<Vec<Abbreviation>> {
        let known: std::collections::HashMap<String, Abbreviation> = self.abbreviations()?.into_iter().map(|a| (a.id.clone(), a)).collect();
        // (kind, folded name) -> (name, short -> uses)
        let mut seen: std::collections::BTreeMap<(String, String), (String, std::collections::BTreeMap<String, i64>)> = Default::default();
        {
            let db = self.0.read()?;
            let mut add = |kind: &str, full: String, short: String| {
                let entry = seen.entry((kind.to_string(), fold(&full))).or_insert_with(|| (full, Default::default()));
                *entry.1.entry(short).or_default() += 1;
            };
            let mut statement = db
                .prepare("SELECT trim(container_title), trim(container_short) FROM sources WHERE trashed_at IS NULL AND trim(coalesce(container_title, '')) <> '' AND trim(coalesce(container_short, '')) <> ''")
                .map_err(e)?;
            for row in statement.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(e)? {
                let (full, short) = row.map_err(e)?;
                if fold(&full) != fold(&short) {
                    add("journal", full, short);
                }
            }
            let mut statement = db.prepare("SELECT trim(series), extra FROM sources WHERE trashed_at IS NULL AND trim(coalesce(series, '')) <> '' AND extra LIKE '%tex.shortseries%'").map_err(e)?;
            for row in statement.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(e)? {
                let (full, extra) = row.map_err(e)?;
                if let Some((_, short)) = tex_lines(&extra).into_iter().find(|(k, _)| k == "shortseries") {
                    add("series", full, short);
                }
            }
        }
        let mut changed = Vec::new();
        for ((kind, _), (full, shorts)) in seen {
            let Some((short, _)) = shorts.into_iter().max_by(|a, b| a.1.cmp(&b.1).then(b.0.cmp(&a.0))) else { continue };
            let id = abbreviation_id(&kind, &full);
            if known.get(&id).is_some_and(|k| !k.learned || k.short == short) {
                continue;
            }
            changed.push(Abbreviation { id, kind, full, short, learned: true });
        }
        if !changed.is_empty() {
            self.ensure()?;
            self.put_abbreviations(&changed)?;
        }
        Ok(changed)
    }

    /// The library sources (not in the Trash) a rule's filters match.
    fn candidates(db: &Connection, rule: &Rule) -> Result<Vec<String>> {
        let mut sql = String::from("SELECT s.id FROM sources s WHERE s.trashed_at IS NULL AND s.merged_into IS NULL");
        let mut values = Vec::new();
        for filter in &rule.filters {
            let (condition, more) = condition(filter).ok_or("A filter of the rule is not one the library knows")?;
            sql.push_str(" AND ");
            sql.push_str(&condition);
            values.extend(more);
        }
        sql.push_str(" ORDER BY s.added_at, s.id");
        let mut statement = db.prepare(&sql).map_err(e)?;
        statement.query_map(params_from_iter(values.iter()), |r| r.get(0)).map_err(e)?.collect::<std::result::Result<_, _>>().map_err(e)
    }

    /// What a rule (saved or not) would change in the library: how many sources, and the first `limit`.
    pub fn preview(&self, rule: &Rule, limit: usize) -> Result<Previewed> {
        validate(rule)?;
        let column = column(&rule.field).ok_or("Unknown field")?;
        let db = self.0.read()?;
        let mut out = Previewed::default();
        for id in Self::candidates(&db, rule)? {
            let before = current(&db, &id, column)?;
            let Some(after) = rule.change.apply(before.as_deref().unwrap_or(""))? else { continue };
            out.count += 1;
            if out.changes.len() < limit {
                let title = current(&db, &id, "title")?.unwrap_or_default();
                out.changes.push(Preview { id, title, before, after: Some(after).filter(|a| !a.is_empty()) });
            }
        }
        Ok(out)
    }

    /// Runs the given rules (all enabled ones without `ids`) over the library as one journaled
    /// operation, after a pinned checkpoint.
    pub fn apply(&self, ids: Option<&[String]>) -> Result<Applied> {
        let rules: Vec<Rule> = self.list()?.into_iter().filter(|r| r.enabled && ids.is_none_or(|ids| ids.contains(&r.id))).collect();
        if rules.is_empty() {
            return Err("No rule to apply".into());
        }
        let chosen: Vec<String> = rules.iter().map(|r| r.id.clone()).collect();
        let sources: Vec<String> = {
            let db = self.0.read()?;
            let mut all = Vec::new();
            for rule in &rules {
                for id in Self::candidates(&db, rule)? {
                    if !all.contains(&id) {
                        all.push(id);
                    }
                }
            }
            all
        };
        let label = match rules.as_slice() {
            [one] if !one.name.trim().is_empty() => format!("Apply rule “{}”", one.name.trim()),
            [_] => "Apply a rule".to_string(),
            many => format!("Apply {} rules", many.len()),
        };
        let checkpoint = self.0.checkpoint(&format!("Before: {label}"))?;
        let (affected, entry) = self.0.journaled("rules", &label, &sources, |db, _| {
            let mut affected = 0;
            for id in &sources {
                let written = run(db, id, None, Some(&chosen))?;
                if !written.is_empty() {
                    sync_graph(db, id, Some(&written))?;
                    refresh_fts(db, id)?;
                    affected += 1;
                }
            }
            Ok(affected)
        })?;
        Ok(Applied { checkpoint, operation: Operation { affected, entry } })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::SourceInput;

    fn source(store: &Store, title: &str, container: &str) -> String {
        let mut fields = Map::new();
        fields.insert("title".into(), json!(title));
        fields.insert("containerTitle".into(), json!(container));
        store.insert_source(SourceInput { kind: "reference".into(), fields, ..Default::default() }).unwrap().id
    }

    fn rule(value: Json) -> Rule {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn rules_fix_existing_sources_after_a_checkpoint_and_every_new_one_keeping_the_original_once() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let old = source(&store, "Old paper", "J. Econ.");
        let other = source(&store, "Other", "Nature");
        let rules = Rules(&store);
        assert!(rules.save(&rule(json!({"field": "doi", "op": "set", "value": "x"}))).is_ok_and(|r| !r.id.is_empty()));
        assert!(rules.save(&rule(json!({"field": "year", "op": "set", "value": "1"}))).is_err(), "only text fields");
        assert!(rules.save(&rule(json!({"field": "title", "op": "regex", "pattern": "(", "replacement": ""}))).is_err());
        for r in rules.list().unwrap() {
            rules.delete(&r.id).unwrap();
        }
        let journal = rules
            .save(&rule(json!({"name": "Journal", "field": "containerTitle", "op": "replace", "from": "j. econ.", "to": "Journal of Economics", "match": [{"field": "container", "value": "Econ"}]})))
            .unwrap();
        rules.save(&rule(json!({"field": "containerTitle", "op": "regex", "pattern": "^Journal of ", "replacement": "J ", "order": 1, "enabled": false}))).unwrap();
        // The preview counts what it would change; applying is one entry after a pinned checkpoint.
        let preview = rules.preview(&journal, 10).unwrap();
        assert_eq!((preview.count, preview.changes[0].id.as_str(), preview.changes[0].after.as_deref()), (1, old.as_str(), Some("Journal of Economics")));
        let applied = rules.apply(None).unwrap();
        assert!(applied.checkpoint.pinned && applied.operation.affected == 1);
        assert_eq!(store.source(&old).unwrap().unwrap().field("containerTitle"), Some("Journal of Economics"));
        assert_eq!(store.source(&other).unwrap().unwrap().field("containerTitle"), Some("Nature"));
        let container = store.source_origins(&old).unwrap().fields["containerTitle"].clone();
        assert_eq!((container["origin"]["kind"].as_str(), container["origin"]["rule"].as_str()), (Some("rule"), Some(journal.id.as_str())), "{container}");
        assert_eq!(container["previous"], json!("J. Econ."));
        // Undo puts the old value back; a new source is fixed as it is added.
        store.undo().unwrap();
        assert_eq!(store.source(&old).unwrap().unwrap().field("containerTitle"), Some("J. Econ."));
        let new = source(&store, "New paper", "J. Econ.");
        assert_eq!(store.source(&new).unwrap().unwrap().field("containerTitle"), Some("Journal of Economics"));
    }

    #[test]
    fn abbreviations_are_learned_from_the_library_kept_from_the_list_and_filled_in() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let mut fields = Map::new();
        fields.insert("title".into(), json!("A"));
        fields.insert("containerTitle".into(), json!("Journal of Economics"));
        fields.insert("containerShort".into(), json!("J. Econ."));
        fields.insert("series".into(), json!("Lecture Notes in Computer Science"));
        fields.insert("extra".into(), json!("tex.shortseries: LNCS\ntex.howpublished: online"));
        store.insert_source(SourceInput { kind: "reference".into(), fields, ..Default::default() }).unwrap();
        assert_eq!(tex_lines("note\ntex.shortseries: LNCS\ntex.: x"), vec![("shortseries".to_string(), "LNCS".to_string())]);
        let rules = Rules(&store);
        let mine = rules.save_abbreviation("journal", "American Economic Review", "Am. Econ. Rev.").unwrap();
        assert!(rules.save_abbreviation("venue", "X", "Y").is_err());
        let learned = rules.learn().unwrap();
        assert_eq!(learned.iter().map(|a| (a.kind.as_str(), a.short.as_str())).collect::<Vec<_>>(), [("journal", "J. Econ."), ("series", "LNCS")]);
        assert!(rules.learn().unwrap().is_empty(), "nothing new the second time");
        // Matching ignores case and punctuation; the person's entry stays when learning.
        assert_eq!(store.abbreviation("journal", "journal of economics").unwrap().as_deref(), Some("J. Econ."));
        assert_eq!(store.abbreviation("series", "Lecture notes in computer science").unwrap().as_deref(), Some("LNCS"));
        assert!(rules.abbreviations().unwrap().iter().any(|a| a.id == mine.id && !a.learned));
        // A new source with a known journal gets its short form.
        let added = source(&store, "B", "American Economic Review");
        assert_eq!(store.source(&added).unwrap().unwrap().field("containerShort"), Some("Am. Econ. Rev."));
        rules.delete_abbreviation(&mine.id).unwrap();
        assert_eq!(store.abbreviation("journal", "American Economic Review").unwrap(), None);
    }
}
