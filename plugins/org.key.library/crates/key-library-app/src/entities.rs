// The library's pages of people, venues, topics and tags, the graph around a source, the
// relation maps, person merges and property options (key-store's graph.rs, relations.rs and
// properties.rs); related sources; the tag manager's suggestions and plans. They read what
// lookups stored; the lookups themselves are org.key.metadata's (asked through the host's
// `library.import` seam), so these pages keep showing what was found while it is off.
use crate::{Library, arg, out};
use key_store::tag_plan::TagPlan;
use serde_json::Value as Json;

pub fn dispatch(library: &Library, command: &str, args: &Json) -> Option<Result<Json, String>> {
    let store = &library.store;
    let result = match command {
        // The graph around one source, and the pages of a person, venue and topic.
        "store_source_graph" => arg::<String>(args, "id").and_then(|id| {
            library.focus(&id);
            out(store.source_graph(&id)?)
        }),
        "store_person" => arg::<String>(args, "id").and_then(|id| out(store.person_page(&id)?)),
        "store_venue" => arg::<String>(args, "id").and_then(|id| out(store.venue_page(&id)?)),
        "store_topic" => arg::<String>(args, "id").and_then(|id| out(store.topic_page(&id)?)),
        "store_tag" => arg::<String>(args, "id").and_then(|id| out(store.tag_page(&id)?)),
        "store_map_centers" => arg::<String>(args, "text").and_then(|text| out(store.find_map_centers(&text, 10)?)),
        // The relations around any of them (or a tag, collection or source), for the maps.
        "store_relation_map" => (|| {
            let limit = arg::<Option<usize>>(args, "limit")?.unwrap_or(8);
            out(store.relation_map(&arg::<String>(args, "kind")?, &arg::<String>(args, "id")?, limit)?)
        })(),
        "store_merge_suggestions" => store.merge_suggestions().and_then(out),
        "store_merge_people" => (|| out(store.merge_people(&arg::<String>(args, "keep")?, &arg::<String>(args, "other")?)?))(),
        "store_merge_dismiss" => (|| out(store.dismiss_merge(&arg::<String>(args, "personId")?, &arg::<String>(args, "otherId")?)?))(),
        "store_property_options" => arg::<String>(args, "name").and_then(|name| out(store.property_options(&name)?)),
        "store_rename_property_option" => (|| out(store.rename_property_option(&arg::<String>(args, "name")?, &arg::<String>(args, "from")?, &arg::<String>(args, "to")?)?))(),
        // Related items: linked by hand (journaled), and what the library knows on its own.
        "store_related" => arg::<String>(args, "id").and_then(|id| out(store.related_sources(&store.resolve_source_id(&id)?)?)),
        "store_link_related" => (|| {
            let linked = arg::<Option<bool>>(args, "linked")?.unwrap_or(true);
            out(store.link_related(&arg::<String>(args, "a")?, &arg::<String>(args, "b")?, linked)?)
        })(),
        // The tag manager: suggestions with each one's planned change (`dismissed` defaults to
        // the stored list), a plan as the operation `store_tag_apply` takes, with its preview.
        "store_tag_suggestions" => (|| {
            let dismissed: Option<Vec<String>> = arg(args, "dismissed")?;
            let max_themes: Option<usize> = arg(args, "maxThemes")?;
            out(store.tag_suggestions(dismissed, max_themes)?)
        })(),
        "store_tag_convert_defaults" => arg::<Vec<String>>(args, "tags").and_then(|tags| out(key_store::tag_analysis::convert_defaults(&tags))),
        "store_tag_plan" => arg::<TagPlan>(args, "plan").and_then(|plan| out(store.tag_plan(&plan)?)),
        _ => return None,
    };
    Some(result)
}
