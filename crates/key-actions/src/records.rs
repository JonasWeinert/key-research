//! Legacy workspace records retain key-library's revision fences, FTS and project scope.
use crate::desktop::{Definition, input, spec};
use serde_json::{Map, Value, json};

input!(Get, get, "workspace_record", { id: String, });
input!(List, list, "workspace_records", { project_id: Option<String>, query: Option<String>, limit: Option<usize>, offset: Option<usize>, });
input!(Save, save, "workspace_save_record", { id: Option<String>, kind: String, title: String, properties: Map<String, Value>, body: String, expected_revision: Option<i64>, });

pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    let optional_string = json!({"type":["string","null"]});
    let count = json!({"type":["integer","null"],"minimum":0});
    let record = json!({"type":"object","properties":{
        "id":string,"kind":string,"documentHash":optional_string,"title":string,
        "properties":{"type":"object"},"body":string,"revision":{"type":"integer"},"updatedAt":{"type":"integer"}
    },"required":["id","kind","documentHash","title","properties","body","revision","updatedAt"]});
    let mut optional_record = record.clone();
    optional_record["type"] = json!(["object", "null"]);
    vec![
        Definition {
            spec: spec(
                "library.records.get",
                "Read workspace record",
                "Read one explicit legacy workspace record including body, properties and revision; a missing record returns null.",
                false,
                json!({"id":string}),
                &["id"],
                optional_record,
            ),
            command: "workspace_record",
            prepare: get,
        },
        Definition {
            spec: spec(
                "library.records.list",
                "List workspace records",
                "Read visible records through existing project filtering, phrase search, updated-time/id ordering and pagination. Defaults are limit 100 and offset 0; the store clamps limits to 1–500.",
                false,
                json!({"projectId":optional_string,"query":optional_string,"limit":count,"offset":count}),
                &[],
                json!({"type":"array","items":record.clone()}),
            ),
            command: "workspace_records",
            prepare: list,
        },
        Definition {
            spec: spec(
                "library.records.save",
                "Save workspace record",
                "Create or save one legacy workspace record through its existing transaction and FTS update. Existing records require their exact expectedRevision; kind, title and size validation remain in key-library.",
                true,
                json!({"id":optional_string,"kind":string,"title":string,"properties":{"type":"object"},"body":string,"expectedRevision":{"type":["integer","null"]}}),
                &["kind", "title", "properties", "body"],
                record,
            ),
            command: "workspace_save_record",
            prepare: save,
        },
    ]
}
