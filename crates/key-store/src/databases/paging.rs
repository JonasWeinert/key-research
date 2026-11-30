//! Bounded public relation projection; stored/evaluated cells remain complete arrays.
use super::*;

pub const RELATION_PREVIEW: usize = 8;

impl Store {
    /// Project only visible relation previews and count children without loading their refs.
    pub fn project_database_window(&self, schema: &Schema, view: &ViewSpec, rows: &mut [SnapshotRow]) -> Result<()> {
        let done = match &schema.done_column {
            Some(column) => self.database_child_done_counts(rows, column)?,
            None => Default::default(),
        };
        let db = self.read()?;
        let mut count = db.prepare_cached("SELECT count(*) FROM db_rows WHERE database_id=?1 AND parent_id=?2").map_err(e)?;
        let mut children = db.prepare_cached("SELECT id FROM db_rows WHERE database_id=?1 AND parent_id=?2 ORDER BY rank,id LIMIT 8").map_err(e)?;
        for row in rows {
            let database: String = db.query_row("SELECT database_id FROM db_rows WHERE id=?1", [&row.id], |r| r.get(0)).map_err(e)?;
            row.child_count = count.query_row(params![database, row.id], |r| r.get::<_, i64>(0)).map_err(e)? as usize;
            row.child_done = done.get(&row.id).copied().unwrap_or(0);
            if !view.hidden_columns.iter().any(|id| id == "$parent") {
                let refs: Vec<_> = row.parent_id.iter().map(|id| ItemRef::new("record", &database, Some(&format!("row:{id}")))).collect();
                row.cells.insert("$parent".into(), serde_json::json!({"refs":refs,"more":0}));
            }
            if !view.hidden_columns.iter().any(|id| id == "$subitems") {
                let refs = children.query_map(params![database, row.id], |r| r.get::<_, String>(0)).map_err(e)?
                    .map(|id| id.map(|id| ItemRef::new("record", &database, Some(&format!("row:{id}")))))
                    .collect::<std::result::Result<Vec<_>, _>>().map_err(e)?;
                row.cells.insert("$subitems".into(), serde_json::json!({"more":row.child_count.saturating_sub(refs.len()),"refs":refs}));
            }
            for column in schema.columns.iter().filter(|column| column.kind == "relation") {
                if let Some(Json::Array(refs)) = row.cells.get_mut(&column.id) {
                    let total = refs.len();
                    refs.truncate(RELATION_PREVIEW);
                    let refs = std::mem::take(refs);
                    row.cells.insert(column.id.clone(), serde_json::json!({"more":total.saturating_sub(refs.len()),"refs":refs}));
                }
            }
            row.cells.retain(|id, _| !view.hidden_columns.contains(id));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn window_previews_bound_relations_and_omit_hidden_cells() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let schema: Schema = serde_json::from_value(json!({"columns":[
            {"id":"title","name":"Title","type":"title","config":{}},
            {"id":"links","name":"Links","type":"relation","config":{}},
            {"id":"done","name":"Done","type":"checkbox","config":{}}
        ],"titleColumn":"title","doneColumn":"done","views":[]})).unwrap();
        store.create_database("db", &schema).unwrap();
        let refs: Vec<_> = (0..12).map(|i| json!({"kind":"record","id":format!("ref-{i}")})).collect();
        let mut ops = vec![json!({"type":"addRow","rowId":"root","rank":"A","cells":{"title":"Root","links":refs}})];
        for i in 0..12 { ops.push(json!({"type":"addRow","rowId":format!("child-{i:02}"),"rank":format!("B{i:02}A"),"parentId":"root","cells":{"done":i%2==0}})); }
        let revision = store.database("db").unwrap().unwrap().revision;
        store.apply_database_ops("db", revision, &serde_json::from_value::<Vec<DatabaseOp>>(json!(ops)).unwrap()).unwrap();
        let mut snapshot = store.database_snapshot("db").unwrap();
        let mut window = snapshot.window(&ViewSpec::default(), 0, 1).unwrap();
        store.project_database_window(&schema, &ViewSpec::default(), &mut window.rows).unwrap();
        let row = &window.rows[0];
        assert_eq!((row.child_count, row.child_done), (12, 6));
        for id in ["links", "$subitems"] {
            assert_eq!(row.cells[id]["more"], 4);
            assert_eq!(row.cells[id]["refs"].as_array().unwrap().len(), 8);
        }
        assert_eq!(row.cells["$subitems"]["refs"][7]["anchor"], "row:child-07");
        assert_eq!(window.refs(&schema).len(), 16);
        let bounded = ViewSpec { bounded_relations: true, ..Default::default() };
        let bounded_window = snapshot.window(&bounded, 0, 1).unwrap();
        assert_eq!(bounded_window.rows[0].cells["links"]["refs"].as_array().unwrap().len(), 8);
        assert_eq!(bounded_window.rows[0].cells["links"]["more"], 4);
        // Evaluation/storage retain the complete relation when projection is not requested.
        assert_eq!(snapshot.window(&ViewSpec::default(), 0, 1).unwrap().rows[0].cells["links"].as_array().unwrap().len(),12);
        let filtered = ViewSpec { bounded_relations: true, hidden_columns:vec!["links".into()],
            filter:Some(ViewFilter::Condition { column:"links".into(), op:"is".into(), value:json!(refs) }), ..Default::default() };
        let filtered_window = snapshot.window(&filtered,0,1).unwrap();
        assert_eq!(filtered_window.total,1);
        assert!(!filtered_window.rows[0].cells.contains_key("links"));
        let hidden = ViewSpec { hidden_columns: vec!["links".into(), "$subitems".into(), "$parent".into(), "title".into()], ..Default::default() };
        let mut window = snapshot.window(&hidden, 0, 1).unwrap();
        store.project_database_window(&schema, &hidden, &mut window.rows).unwrap();
        assert!(window.rows[0].cells.is_empty());
        assert_eq!(window.rows[0].child_count, 12);
        assert!(window.refs(&schema).is_empty());
    }
}
