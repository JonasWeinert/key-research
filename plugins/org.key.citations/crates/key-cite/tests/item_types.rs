// L1: the legal, post, performance and score types cite as their CSL types, and a legal
// source's court, docket, reporter and jurisdiction (kept as properties) reach CSL.
use key_cite::csl_json;
use serde_json::{Value as Json, json};

fn csl(source: Json) -> Json {
    let mut s = source;
    let m = s.as_object_mut().unwrap();
    for (k, v) in [
        ("kind", json!("reference")),
        ("creators", json!([])),
        ("tags", json!([])),
        ("properties", json!({})),
        ("collections", json!([])),
        ("starred", json!(false)),
        ("indexStatus", json!("ready")),
        ("indexedChunks", json!(0)),
        ("indexTotal", json!(0)),
        ("addedAt", json!(0)),
        ("updatedAt", json!(0)),
        ("noteCount", json!(0)),
        ("annotationCount", json!(0)),
    ] {
        m.entry(k).or_insert(v);
    }
    csl_json::from_source(&serde_json::from_value(s).unwrap())
}

#[test]
fn new_item_types_cite_as_their_csl_types() {
    for (item, expected) in [
        ("case", "legal_case"),
        ("statute", "legislation"),
        ("bill", "bill"),
        ("hearing", "hearing"),
        ("forum-post", "post"),
        ("social-post", "post"),
        ("performance", "performance"),
        ("musical-score", "musical_score"),
        ("edited-volume", "book"),
    ] {
        assert_eq!(csl_json::csl_type(item), expected, "{item}");
    }
    for (csl_type, item) in [("legal_case", "case"), ("legislation", "statute"), ("bill", "bill"), ("post", "forum-post"), ("musical_score", "musical-score"), ("book", "book")] {
        assert_eq!(csl_json::item_type_from_csl(csl_type), item, "{csl_type}");
    }
    let case = csl(json!({
        "id": "brown", "itemType": "case", "title": "Brown v. Board of Education", "date": "1954-05-17", "volume": "347", "pages": "483",
        "properties": {"Court": "Supreme Court of the United States", "Docket number": "1", "Reporter": "U.S.", "Jurisdiction": "us"},
    }));
    assert_eq!(case["type"], "legal_case");
    assert_eq!((case["authority"].as_str(), case["number"].as_str(), case["container-title"].as_str(), case["jurisdiction"].as_str()), (Some("Supreme Court of the United States"), Some("1"), Some("U.S."), Some("us")));
}
