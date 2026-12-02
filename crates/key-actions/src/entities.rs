//! People, journals, topics and tags as pages, their relation maps, person merges and a
//! source's highlights. Every action names its entity explicitly and keeps the existing
//! store handlers, reading what lookups stored (the lookups and their cached metrics are org.key.metadata's).
use crate::desktop::{Definition, input, spec};
use serde_json::{Value, json};

input!(Person, person, "store_person", { id: String, });
input!(Venue, venue, "store_venue", { id: String, });
input!(Topic, topic, "store_topic", { id: String, });
input!(Tag, tag, "store_tag", { id: String, });
input!(Suggestions, suggestions, "store_merge_suggestions", {});
input!(Merge, merge, "store_merge_people", { keep: String, other: String, });
input!(Dismiss, dismiss, "store_merge_dismiss", { person_id: String, other_id: String, });
input!(RelationMap, relation_map, "store_relation_map", { kind: String, id: String, limit: Option<u32>, });
input!(Centers, centers, "store_map_centers", { text: String, });
input!(Highlights, highlights, "library_annotations", { hash: String, });

pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    let id = json!({"id":string});
    let page = json!({"type":["object","null"]});
    let get = |name: &str,
               title: &str,
               what: &str,
               command: &'static str,
               prepare: fn(Value) -> Result<crate::PreparedCall, String>| {
        Definition {
            spec: spec(
                name,
                title,
                &format!(
                    "Read the stored page of an explicit {what} id: its details, related entities and counts, or null when there is none."
                ),
                false,
                id.clone(),
                &["id"],
                page.clone(),
            ),
            command,
            prepare,
        }
    };
    vec![
        get(
            "library.person.get",
            "Read a person",
            "person",
            "store_person",
            person,
        ),
        get(
            "library.venue.get",
            "Read a journal",
            "journal (venue)",
            "store_venue",
            venue,
        ),
        get(
            "library.topic.get",
            "Read a topic",
            "topic",
            "store_topic",
            topic,
        ),
        get(
            "library.tag.get",
            "Read a tag",
            "tag name as",
            "store_tag",
            tag,
        ),
        Definition {
            spec: spec(
                "library.person.merge.suggestions",
                "List possible duplicate people",
                "List unanswered pairs of people who might be the same, each with the suggested person to keep, the other and the reason, oldest first.",
                false,
                json!({}),
                &[],
                json!({"type":"array","items":{"type":"object","properties":{"person":{"type":"object"},"other":{"type":"object"},"reason":string},"required":["person","other","reason"]}}),
            ),
            command: "store_merge_suggestions",
            prepare: suggestions,
        },
        Definition {
            spec: spec(
                "library.person.merge",
                "Merge two people",
                "Fold the explicit other person into keep: its sources, spellings, identifiers keep lacks and links. Returns the kept person.",
                true,
                json!({"keep":string,"other":string}),
                &["keep", "other"],
                json!({"type":"object"}),
            ),
            command: "store_merge_people",
            prepare: merge,
        },
        Definition {
            spec: spec(
                "library.person.merge.dismiss",
                "Not the same person",
                "Dismiss the merge suggestion between two explicit people, in either order, so it is not suggested again.",
                true,
                json!({"personId":string,"otherId":string}),
                &["personId", "otherId"],
                json!({"type":"null"}),
            ),
            command: "store_merge_dismiss",
            prepare: dismiss,
        },
        Definition {
            spec: spec(
                "library.relation.map",
                "Read a relation map",
                "Read the relations around an explicit center for the relation map. kind is person, venue, topic (or field), tag, collection or source; a center that does not exist, including one of another kind, is null. limit defaults to 8 and is clamped to 1–40 per relation.",
                false,
                json!({"kind":string,"id":string,"limit":{"type":["integer","null"],"minimum":0}}),
                &["kind", "id"],
                json!({"type":["object","null"]}),
            ),
            command: "store_relation_map",
            prepare: relation_map,
        },
        Definition {
            spec: spec(
                "library.relation.centers",
                "Find relation map centers",
                "Find up to ten people, journals, topics and tags with a word starting with the text, most-used first, as relation map centers. Blank text finds none.",
                false,
                json!({"text":string}),
                &["text"],
                json!({"type":"array","items":{"type":"object"}}),
            ),
            command: "store_map_centers",
            prepare: centers,
        },
        Definition {
            spec: spec(
                "annotation.highlight.list",
                "List a source's highlights",
                "List the highlights and notes on the source an explicit source id or file content hash names, in their stored order. A hash no source has falls back to the existing legacy-library annotations.",
                false,
                json!({"hash":string}),
                &["hash"],
                json!({"type":"array","items":{"type":"object"}}),
            ),
            command: "library_annotations",
            prepare: highlights,
        },
    ]
}
