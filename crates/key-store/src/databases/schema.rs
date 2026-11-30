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
    #[serde(default)]
    pub views: Vec<Json>,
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
        Ok(())
    }
}
