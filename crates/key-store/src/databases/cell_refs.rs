//! Read a relation page directly from storage, without opening or retaining a snapshot.
use super::*;

#[derive(Debug, Serialize)]
pub struct CellRefs {
    pub refs: Vec<ItemRef>,
    pub total: usize,
}
impl Store {
    pub fn database_cell_refs(&self, database: &str, row: &str, column: &str, offset: usize, limit: usize) -> Result<CellRefs> {
        let db = self.read()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let schema: Option<String> = tx.query_row("SELECT schema FROM db_databases WHERE id=?1", [database], |r| r.get(0)).optional().map_err(e)?;
        let schema: Schema = serde_json::from_str(&schema.ok_or("Unknown database")?).map_err(e)?;
        if !matches!(column, "$parent" | "$subitems") && !schema.columns.iter().any(|c| c.id == column && c.kind == "relation") {
            return Err("Unknown relation column".into());
        }
        let parent: Option<Option<String>> = tx.query_row("SELECT parent_id FROM db_rows WHERE database_id=?1 AND id=?2", params![database, row], |r| r.get(0)).optional().map_err(e)?;
        let parent = parent.ok_or("Unknown database row")?;
        let limit = limit.min(200) as i64;
        let offset = offset.min(i64::MAX as usize) as i64;
        let result = match column {
            "$parent" => {
                let total = usize::from(parent.is_some());
                let refs = parent.into_iter().skip(offset as usize).take(limit as usize)
                    .map(|id| ItemRef::new("record", database, Some(&format!("row:{id}")))).collect();
                CellRefs { refs, total }
            }
            "$subitems" => {
                let total = tx.query_row("SELECT count(*) FROM db_rows WHERE database_id=?1 AND parent_id=?2", params![database, row], |r| r.get::<_, i64>(0)).map_err(e)? as usize;
                let mut stmt = tx.prepare("SELECT id FROM db_rows WHERE database_id=?1 AND parent_id=?2 ORDER BY rank,id LIMIT ?3 OFFSET ?4").map_err(e)?;
                let refs = stmt.query_map(params![database, row, limit, offset], |r| r.get::<_, String>(0)).map_err(e)?
                    .map(|id| id.map(|id| ItemRef::new("record", database, Some(&format!("row:{id}")))))
                    .collect::<std::result::Result<Vec<_>, _>>().map_err(e)?;
                CellRefs { refs, total }
            }
            _ => {
                // json_each binds the column key, so quotes and punctuation in IDs are safe.
                let total = tx.query_row("SELECT coalesce((SELECT json_array_length(cell.value) FROM db_rows row, json_each(row.cells) cell WHERE row.database_id=?1 AND row.id=?2 AND cell.key=?3 AND cell.type='array'),0)", params![database,row,column], |r| r.get::<_, i64>(0)).map_err(e)? as usize;
                let mut stmt = tx.prepare("SELECT ref.value FROM db_rows row, json_each(row.cells) cell, json_each(cell.value) ref WHERE row.database_id=?1 AND row.id=?2 AND cell.key=?3 AND cell.type='array' ORDER BY ref.key LIMIT ?4 OFFSET ?5").map_err(e)?;
                let values = stmt.query_map(params![database,row,column,limit,offset], |r| r.get::<_, String>(0)).map_err(e)?
                    .collect::<std::result::Result<Vec<_>, _>>().map_err(e)?;
                let refs = values.into_iter().map(|value| serde_json::from_str(&value).map_err(e)).collect::<Result<Vec<_>>>()?;
                CellRefs { refs, total }
            }
        };
        tx.commit().map_err(e)?;
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn cell_ref_pages_preserve_order_and_validate_addresses() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let column = "a.\"/b";
        let schema: Schema = serde_json::from_value(json!({"columns":[{"id":"title","name":"Title","type":"title","config":{}},{"id":column,"name":"Links","type":"relation","config":{}}],"titleColumn":"title","views":[]})).unwrap();
        store.create_database("db", &schema).unwrap();
        let refs: Vec<_> = (0..240).map(|i| json!({"kind":"record","id":"target","anchor":format!("row:{i}")})).collect();
        let mut cells = Map::new(); cells.insert(column.into(), json!(refs));
        let mut ops = vec![DatabaseOp::AddRow { row_id:Some("root".into()),rank:"A".into(),subject:None,cells,body:String::new(),parent_id:None }];
        for i in 0..12 { ops.push(serde_json::from_value(json!({"type":"addRow","rowId":format!("c{i:02}"),"rank":format!("B{i:02}A"),"parentId":"root"})).unwrap()); }
        let revision = store.database("db").unwrap().unwrap().revision;
        store.apply_database_ops("db", revision, &ops).unwrap();
        let page = store.database_cell_refs("db","root",column,8,3).unwrap();
        assert_eq!(page.total,240); assert_eq!(page.refs.len(),3); assert_eq!(page.refs[0].anchor.as_deref(),Some("row:8"));
        assert_eq!(store.database_cell_refs("db","root",column,0,usize::MAX).unwrap().refs.len(),200);
        assert!(store.database_cell_refs("db","root",column,usize::MAX,10).unwrap().refs.is_empty());
        let empty = store.database_cell_refs("db","root",column,0,0).unwrap(); assert!(empty.refs.is_empty()); assert_eq!(empty.total,240);
        let children = store.database_cell_refs("db","root","$subitems",8,8).unwrap();
        assert_eq!(children.total,12); assert_eq!(children.refs.len(),4); assert_eq!(children.refs[0].anchor.as_deref(),Some("row:c08"));
        let parent = store.database_cell_refs("db","c00","$parent",0,8).unwrap(); assert_eq!(parent.total,1); assert_eq!(parent.refs[0].anchor.as_deref(),Some("row:root"));
        assert!(store.database_cell_refs("db","c00","$parent",1,8).unwrap().refs.is_empty());
        assert_eq!(store.database_cell_refs("db","c00",column,0,8).unwrap().total,0);
        assert!(store.database_cell_refs("db","missing",column,0,8).is_err());
        assert!(store.database_cell_refs("db","root","title",0,8).is_err());
        assert!(store.database_cell_refs("missing","root",column,0,8).is_err());
    }
}
