// The library's pages of people, venues, topics and tags, the graph around a source, the
// relation maps, person merges and property options (key-store's graph.rs, relations.rs and
// properties.rs). They read what lookups stored; the lookups themselves are org.key.metadata's,
// so these pages keep showing what was found while it is off.
use super::{json_output, library_store::Library};
use crate::ipc::{Output, arg};
use serde_json::Value as Json;

pub fn dispatch(library: &Library, command: &str, args: &Json) -> Option<Result<Output, String>> {
    let store = &library.store;
    let result = match command {
        // The graph around one source, and the pages of a person, venue and topic.
        "store_source_graph" => arg::<String>(args, "id").and_then(|id| {
            library.openalex.focus(&id);
            json_output(store.source_graph(&id)?)
        }),
        "store_person" => arg::<String>(args, "id").and_then(|id| json_output(store.person_page(&id)?)),
        "store_venue" => arg::<String>(args, "id").and_then(|id| json_output(store.venue_page(&id)?)),
        "store_topic" => arg::<String>(args, "id").and_then(|id| json_output(store.topic_page(&id)?)),
        "store_tag" => arg::<String>(args, "id").and_then(|id| json_output(store.tag_page(&id)?)),
        "store_map_centers" => arg::<String>(args, "text").and_then(|text| json_output(store.find_map_centers(&text, 10)?)),
        // The relations around any of them (or a tag, collection or source), for the maps.
        "store_relation_map" => (|| {
            let limit = arg::<Option<usize>>(args, "limit")?.unwrap_or(8);
            json_output(store.relation_map(&arg::<String>(args, "kind")?, &arg::<String>(args, "id")?, limit)?)
        })(),
        "store_merge_suggestions" => store.merge_suggestions().and_then(json_output),
        "store_merge_people" => (|| json_output(store.merge_people(&arg::<String>(args, "keep")?, &arg::<String>(args, "other")?)?))(),
        "store_merge_dismiss" => (|| json_output(store.dismiss_merge(&arg::<String>(args, "personId")?, &arg::<String>(args, "otherId")?)?))(),
        "store_property_options" => arg::<String>(args, "name").and_then(|name| json_output(store.property_options(&name)?)),
        "store_rename_property_option" => (|| {
            json_output(store.rename_property_option(&arg::<String>(args, "name")?, &arg::<String>(args, "from")?, &arg::<String>(args, "to")?)?)
        })(),
        _ => return None,
    };
    Some(result)
}
