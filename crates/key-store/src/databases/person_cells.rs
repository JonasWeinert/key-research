//! Person cells: one value per person in a cell (`{personId: value}`), for anything several
//! people answer independently (screening decisions, ratings, votes). Config:
//! `{options?: [{id,label}], blind?: bool, required?: n, revealTo?: [personId], audit?: bool}`.
//! A blind column shows a viewer only their own entry (`mask_person_cells`, `ViewSpec.viewer`);
//! the state (`person_cell_state`) says whether enough people answered and whether they agree.
use super::column_types::{ColumnType, SortKey};
use super::*;

/// How far a person cell has got: nobody answered, fewer than required, all equal, or differing.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PersonCellState {
    Empty,
    Pending,
    Agree,
    Conflict,
}

impl PersonCellState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Empty => "empty",
            Self::Pending => "pending",
            Self::Agree => "agree",
            Self::Conflict => "conflict",
        }
    }
    fn rank(self) -> usize {
        match self {
            Self::Conflict => 0,
            Self::Pending => 1,
            Self::Agree => 2,
            Self::Empty => 3,
        }
    }
}

/// The entries that hold an answer (null entries are withdrawn answers).
pub fn person_entries(value: &Json) -> Vec<(&str, &Json)> {
    value.as_object().map(|map| map.iter().filter(|(k, v)| !k.starts_with('$') && !v.is_null()).map(|(k, v)| (k.as_str(), v)).collect()).unwrap_or_default()
}

/// The cell's state. Any two differing answers are a conflict, even before `required` people
/// answered; agreement needs at least `required` (at least 1) answers.
pub fn person_cell_state(value: &Json, required: usize) -> PersonCellState {
    let entries = person_entries(value);
    if entries.is_empty() {
        return PersonCellState::Empty;
    }
    if entries.iter().any(|(_, v)| *v != entries[0].1) {
        return PersonCellState::Conflict;
    }
    if entries.len() < required.max(1) { PersonCellState::Pending } else { PersonCellState::Agree }
}

/// The agreed value, when the cell's state is `Agree`.
pub fn person_cell_agreed(value: &Json, required: usize) -> Option<Json> {
    (person_cell_state(value, required) == PersonCellState::Agree).then(|| person_entries(value)[0].1.clone())
}

pub fn person_cell_required(config: &Json) -> usize {
    config.get("required").and_then(Json::as_u64).unwrap_or(1).max(1) as usize
}

fn blind_for(config: &Json, viewer: &str) -> bool {
    config.get("blind").and_then(Json::as_bool) == Some(true)
        && !config.get("revealTo").and_then(Json::as_array).is_some_and(|people| people.iter().any(|p| p.as_str() == Some(viewer)))
}

/// Hides other people's entries in the blind person columns a viewer may not see in full:
/// the viewer keeps their own entry and learns only how many others answered (`$hidden`).
pub fn mask_person_cells(schema: &Schema, cells: &mut Map<String, Json>, viewer: &str) {
    for column in schema.columns.iter().filter(|c| c.kind == "personCell" && blind_for(&c.config, viewer)) {
        if let Some(value) = cells.get_mut(&column.id) {
            let entries = person_entries(value);
            let own = entries.iter().find(|(p, _)| *p == viewer).map(|(_, v)| (*v).clone());
            let hidden = entries.iter().filter(|(p, _)| *p != viewer).count();
            let mut masked = Map::new();
            if let Some(own) = own {
                masked.insert(viewer.to_string(), own);
            }
            if hidden > 0 {
                masked.insert("$hidden".into(), Json::from(hidden));
            }
            *value = if masked.is_empty() { Json::Null } else { Json::Object(masked) };
        }
    }
}

/// Writes one person's entry (null withdraws it), keeping everyone else's.
pub fn set_person_entry(current: Option<&Json>, person: &str, value: &Json) -> Json {
    let mut map = current.and_then(Json::as_object).cloned().unwrap_or_default();
    map.remove("$hidden");
    if value.is_null() {
        map.remove(person);
    } else {
        map.insert(person.to_string(), value.clone());
    }
    if map.is_empty() { Json::Null } else { Json::Object(map) }
}

pub(super) struct PersonCell;

impl PersonCell {
    fn answer_valid(value: &Json, config: &Json) -> bool {
        if config.get("options").and_then(Json::as_array).is_some() {
            value.is_null() || super::column_types::option(value, config)
        } else {
            value.is_null() || value.is_string() || value.is_number() || value.is_boolean()
        }
    }
}

const PERSON_OPS: &[&str] = &["empty", "notEmpty", "conflict", "agree", "pending", "mine", "notMine"];

impl ColumnType for PersonCell {
    fn valid(&self, value: &Json, config: &Json) -> bool {
        value.is_null()
            || value.as_object().is_some_and(|map| map.iter().all(|(person, v)| !person.is_empty() && !person.starts_with('$') && Self::answer_valid(v, config)))
    }
    fn valid_filter(&self, op: &str, value: &Json, _config: &Json) -> bool {
        match op {
            "mine" | "notMine" => value.as_str().is_some_and(|p| !p.is_empty()),
            _ => PERSON_OPS.contains(&op),
        }
    }
    fn operators(&self) -> &'static [&'static str] {
        PERSON_OPS
    }
    fn matches(&self, value: &Json, op: &str, expected: &Json, config: &Json) -> bool {
        let state = person_cell_state(value, person_cell_required(config));
        let has = |person: &Json| person.as_str().is_some_and(|p| person_entries(value).iter().any(|(q, _)| *q == p));
        match op {
            "empty" => state == PersonCellState::Empty,
            "notEmpty" => state != PersonCellState::Empty,
            "conflict" => state == PersonCellState::Conflict,
            "agree" => state == PersonCellState::Agree,
            "pending" => state == PersonCellState::Pending || state == PersonCellState::Empty,
            "mine" => has(expected),
            "notMine" => !has(expected),
            _ => false,
        }
    }
    fn sort_key(&self, value: &Json, config: &Json) -> SortKey {
        let state = person_cell_state(value, person_cell_required(config));
        if state == PersonCellState::Empty { SortKey::Null } else { SortKey::Number(state.rank() as f64) }
    }
    fn group(&self, value: &Json, config: &Json) -> Json {
        Json::from(person_cell_state(value, person_cell_required(config)).as_str())
    }
    /// The state only: a cell's text (search, export) never reveals blind entries.
    fn text(&self, value: &Json, config: &Json) -> String {
        let state = person_cell_state(value, person_cell_required(config));
        if state == PersonCellState::Empty { String::new() } else { state.as_str().to_string() }
    }
    fn convert(&self, _: &Json, _: &str, _: &Json) -> Option<Json> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn schema() -> Schema {
        serde_json::from_value(json!({"columns":[
            {"id":"title","name":"Title","type":"title","config":{}},
            {"id":"tiab","name":"Screening","type":"personCell","config":{"options":[{"id":"in","label":"Include"},{"id":"out","label":"Exclude"}],"blind":true,"required":2,"revealTo":["lead"],"audit":true}}
        ],"titleColumn":"title","views":[]})).unwrap()
    }

    #[test]
    fn states_follow_required_and_disagreement() {
        assert_eq!(person_cell_state(&Json::Null, 2), PersonCellState::Empty);
        assert_eq!(person_cell_state(&json!({"a":"in"}), 2), PersonCellState::Pending);
        assert_eq!(person_cell_state(&json!({"a":"in","b":"in"}), 2), PersonCellState::Agree);
        assert_eq!(person_cell_state(&json!({"a":"in","b":"out"}), 2), PersonCellState::Conflict);
        assert_eq!(person_cell_state(&json!({"a":"in","b":null}), 2), PersonCellState::Pending);
        assert_eq!(person_cell_agreed(&json!({"a":"in","b":"in"}), 2), Some(json!("in")));
        assert_eq!(person_cell_agreed(&json!({"a":"in"}), 2), None);
        assert_eq!(set_person_entry(Some(&json!({"a":"in"})), "b", &json!("out")), json!({"a":"in","b":"out"}));
        assert_eq!(set_person_entry(Some(&json!({"a":"in"})), "a", &Json::Null), Json::Null);
    }

    #[test]
    fn blind_columns_show_only_the_viewers_entry_unless_revealed() {
        let schema = schema();
        let mut cells = Map::new();
        cells.insert("tiab".into(), json!({"a":"in","b":"out"}));
        let mut seen_by_a = cells.clone();
        mask_person_cells(&schema, &mut seen_by_a, "a");
        assert_eq!(seen_by_a["tiab"], json!({"a":"in","$hidden":1}));
        let mut seen_by_c = cells.clone();
        mask_person_cells(&schema, &mut seen_by_c, "c");
        assert_eq!(seen_by_c["tiab"], json!({"$hidden":2}));
        let mut seen_by_lead = cells.clone();
        mask_person_cells(&schema, &mut seen_by_lead, "lead");
        assert_eq!(seen_by_lead["tiab"], json!({"a":"in","b":"out"}));
    }

    #[test]
    fn the_column_type_validates_filters_and_never_texts_entries() {
        let kind = PersonCell;
        let config = &schema().columns[1].config;
        assert!(kind.valid(&json!({"a":"in"}), config));
        assert!(!kind.valid(&json!({"a":"maybe"}), config));
        assert!(!kind.valid(&json!({"$x":"in"}), config));
        assert!(kind.matches(&json!({"a":"in","b":"out"}), "conflict", &Json::Null, config));
        assert!(kind.matches(&json!({"a":"in"}), "mine", &json!("a"), config));
        assert!(kind.matches(&json!({"a":"in"}), "notMine", &json!("b"), config));
        assert!(kind.matches(&json!({"a":"in"}), "pending", &Json::Null, config));
        assert_eq!(kind.text(&json!({"a":"in","b":"out"}), config), "conflict");
        assert!(kind.valid_filter("conflict", &Json::Null, config));
        assert!(!kind.valid_filter("mine", &Json::Null, config));
    }
}
