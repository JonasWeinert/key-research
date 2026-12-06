use super::*;
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Column {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub config: Json,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Schema {
    pub columns: Vec<Column>,
    pub title_column: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub done_column: Option<String>,
    /// Columns that play a part every database understands (tasks, B2): done, due, assignee,
    /// status. `done` is `doneColumn`, kept in step.
    #[serde(default, skip_serializing_if = "Roles::is_empty")]
    pub roles: Roles,
    /// The container this table belongs to (a workspace record listing it, B1); the idle
    /// sweep keeps both sides in step.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub container: Option<String>,
    /// The shared type this database adopts (B3): which column holds each of the type's
    /// fields. Its title is always the database's title column.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adopts: Option<Adoption>,
    /// The template made for each new row (B4), inside the same write.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub add_template: Option<String>,
    #[serde(default)]
    pub views: Vec<Json>,
}

/// A database's column roles (F11): which column says a row is done, when it is due, whom it
/// is assigned to and its status.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Roles {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub done: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub due: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assignee: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
}

/// A database's adoption of a shared type (B3): the type and, per field key, its column.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Adoption {
    #[serde(rename = "type")]
    pub type_id: String,
    #[serde(default)]
    pub fields: std::collections::BTreeMap<String, String>,
}

/// The roles a column can play.
pub const ROLES: &[&str] = &["done", "due", "assignee", "status"];

impl Roles {
    pub fn is_empty(&self) -> bool {
        self.done.is_none() && self.due.is_none() && self.assignee.is_none() && self.status.is_none()
    }
    pub fn get(&self, role: &str) -> Option<&String> {
        match role {
            "done" => self.done.as_ref(),
            "due" => self.due.as_ref(),
            "assignee" => self.assignee.as_ref(),
            "status" => self.status.as_ref(),
            _ => None,
        }
    }
    fn slot(&mut self, role: &str) -> Option<&mut Option<String>> {
        match role {
            "done" => Some(&mut self.done),
            "due" => Some(&mut self.due),
            "assignee" => Some(&mut self.assignee),
            "status" => Some(&mut self.status),
            _ => None,
        }
    }
}

/// Whether a column of type `kind` can play `role`.
pub fn role_fits(role: &str, kind: &str) -> bool {
    match role {
        "done" => kind == "checkbox",
        "due" => kind == "date",
        "assignee" => matches!(kind, "personCell" | "relation" | "select" | "multiSelect" | "text"),
        "status" => kind == "select",
        _ => false,
    }
}

/// Column types a unique key (`config.unique`) can be: one plain value per row.
pub const UNIQUE_KINDS: &[&str] = &["title", "text", "url", "number", "date", "select"];

/// Whether the column is a unique key: no two rows share a non-empty value (text compared
/// trimmed and ignoring case).
pub fn is_unique(column: &Column) -> bool {
    column.config.get("unique").and_then(Json::as_bool).unwrap_or(false)
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Database {
    pub id: String,
    pub schema: Schema,
    pub revision: i64,
    pub updated_at: i64,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseRow {
    pub id: String,
    pub database_id: String,
    pub rank: String,
    pub subject: Option<ItemRef>,
    pub cells: Map<String, Json>,
    pub body: String,
    pub revision: i64,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default)]
    pub parent_id: Option<String>,
}

/// Behavior shared by the stored column types. Null is the empty value for every type.
impl Schema {
    pub fn validate(&self) -> Result<()> {
        let mut ids = HashSet::new();
        for c in &self.columns {
            if c.id.is_empty()
                || c.id.starts_with('$')
                || c.name.trim().is_empty()
                || !ids.insert(&c.id)
                || column_type(&c.kind).is_none()
            {
                return Err("Invalid database column".into());
            }
            if c.kind == "pluginField" && c.config.get("key").and_then(Json::as_str).and_then(crate::plugin_data::query::split_key).is_none() {
                return Err("A plugin field column needs a plugin field".into());
            }
        }
        if !self
            .columns
            .iter()
            .any(|c| c.id == self.title_column && c.kind == "title")
        {
            return Err("A database needs a title column".into());
        }
        if self.done_column.as_ref().is_some_and(|id| !self.columns.iter().any(|column| column.id == *id && column.kind == "checkbox")) {
            return Err("Done column must be a checkbox".into());
        }
        for role in ROLES {
            if let Some(id) = self.roles.get(role) {
                let column = self.columns.iter().find(|c| c.id == *id).ok_or_else(|| format!("The {role} column is not in this database"))?;
                if !role_fits(role, &column.kind) {
                    return Err(format!("{} cannot be the {role} column", column.name));
                }
            }
        }
        if let Some(column) = self.columns.iter().find(|c| is_unique(c) && !UNIQUE_KINDS.contains(&c.kind.as_str())) {
            return Err(format!("{} cannot be a unique key", column.name));
        }
        Ok(())
    }

    /// A schema as given (database.create): a `roles.done` without `doneColumn` becomes it;
    /// then `doneColumn` is the done role.
    pub fn adopt_roles(&mut self) {
        if self.done_column.is_none() {
            self.done_column = self.roles.done.clone();
        }
        self.roles.done = self.done_column.clone();
    }

    /// After a change to the columns: `doneColumn` is the done role, and the other roles whose
    /// column went or no longer fits are cleared.
    pub fn settle_roles(&mut self) {
        // A type's field whose column went is no longer mapped (B3).
        if let Some(adoption) = &mut self.adopts {
            let columns = &self.columns;
            adoption.fields.retain(|_, id| columns.iter().any(|c| c.id == *id));
        }
        self.roles.done = self.done_column.clone();
        let columns = self.columns.clone();
        // The done column keeps its own rules (the ops clear it; validation refuses a wrong one).
        for role in ROLES.iter().filter(|r| **r != "done") {
            if let Some(slot) = self.roles.slot(role)
                && slot.as_ref().is_some_and(|id| !columns.iter().any(|c| c.id == *id && role_fits(role, &c.kind)))
            {
                *slot = None;
            }
        }
    }

    /// Gives `role` to a column, or takes it away (`None`).
    pub fn set_role(&mut self, role: &str, column_id: Option<&str>) -> Result<()> {
        if let Some(id) = column_id {
            let column = self.columns.iter().find(|c| c.id == id).ok_or("Unknown database column")?;
            if !role_fits(role, &column.kind) {
                return Err(format!("{} cannot be the {role} column", column.name));
            }
        }
        let slot = self.roles.slot(role).ok_or_else(|| format!("No such column role: {role}"))?;
        *slot = column_id.map(str::to_string);
        if role == "done" {
            self.done_column = self.roles.done.clone();
        }
        Ok(())
    }
}

/// The reserved cell key for links attached to any column: `{columnId: [ItemRef…]}`.
pub const CELL_LINKS: &str = "$links";

/// Keep stored cells of current columns plus the reserved `$types` and `$links` maps, the
/// latter pruned to current columns, so deleted columns lose their values and links lazily.
pub fn retain_cells(cells: &mut Map<String, Json>, schema: &Schema) {
    cells.retain(|id, _| id == "$types" || id == CELL_LINKS || schema.columns.iter().any(|c| c.id == *id));
    if let Some(Json::Object(links)) = cells.get_mut(CELL_LINKS) {
        links.retain(|id, refs| schema.columns.iter().any(|c| c.id == *id && c.kind != "relation") && refs.as_array().is_some_and(|r| !r.is_empty()));
    }
    if cells.get(CELL_LINKS).and_then(Json::as_object).is_some_and(Map::is_empty) {
        cells.remove(CELL_LINKS);
    }
}

/// The links attached to one column of a row.
pub fn cell_links(cells: &Map<String, Json>, column: &str) -> Vec<ItemRef> {
    cells.get(CELL_LINKS).and_then(|links| links.get(column)).and_then(Json::as_array)
        .map(|refs| refs.iter().filter_map(|v| serde_json::from_value(v.clone()).ok()).collect())
        .unwrap_or_default()
}
