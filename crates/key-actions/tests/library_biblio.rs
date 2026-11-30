mod common;
use common::{exact, rejected};
use serde_json::json;

#[test]
fn bibliography_key_and_autoexport_actions_prepare_exact_existing_commands() {
    exact(&[
        (
            "library.bibliography.preview",
            "store_biblio_preview",
            json!({"path":null,"text":"@a{x,}","fileName":null,"format":null}),
        ),
        (
            "library.bibliography.import",
            "store_biblio_import",
            json!({"text":"[]","fileName":"c.json","format":"csl-json","options":{"collectionId":"c"}}),
        ),
        (
            "library.bibliography.progress",
            "store_biblio_progress",
            json!({}),
        ),
        (
            "library.bibliography.history",
            "store_biblio_history",
            json!({}),
        ),
        (
            "library.bibliography.undo",
            "store_biblio_undo",
            json!({"id":"i"}),
        ),
        (
            "library.bibliography.export",
            "store_biblio_export",
            json!({"format":"ris","scope":{"ids":["s"]},"path":"/x.ris"}),
        ),
        (
            "library.bibliography.copy",
            "store_biblio_copy",
            json!({"ids":["s"],"format":"bibtex"}),
        ),
        (
            "library.bibliography.copy",
            "store_biblio_copy",
            json!({"sources":[{"title":"T"}],"format":"bibtex"}),
        ),
        (
            "library.bibliography.upsert",
            "store_biblio_upsert",
            json!({"existingPath":"/a.bib","incomingPath":"/b.bib"}),
        ),
        (
            "library.citationKey.get",
            "store_citation_key",
            json!({"id":"s"}),
        ),
        (
            "library.citationKey.set",
            "store_citation_key_set",
            json!({"id":"s","key":"k","pinned":true}),
        ),
        (
            "library.citationKey.pin",
            "store_citation_key_pin",
            json!({"id":"s","pinned":false}),
        ),
        (
            "library.citationKey.regenerate",
            "store_citation_key_regenerate",
            json!({"ids":["s"]}),
        ),
        (
            "library.citationKey.pattern",
            "store_citation_key_pattern",
            json!({}),
        ),
        (
            "library.citationKey.setPattern",
            "store_citation_key_pattern",
            json!({"pattern":"[auth][year]","regenerate":true}),
        ),
        (
            "library.citationKey.preview",
            "store_citation_key_preview",
            json!({"pattern":"[auth]"}),
        ),
        (
            "library.autoExport.targets",
            "store_autoexport_targets",
            json!({}),
        ),
        (
            "library.autoExport.save",
            "store_autoexport_save",
            json!({"target":{"path":"/x.bib"}}),
        ),
        (
            "library.autoExport.remove",
            "store_autoexport_remove",
            json!({"id":"t"}),
        ),
        (
            "library.autoExport.run",
            "store_autoexport_run",
            json!({"id":"t"}),
        ),
        ("library.autoExport.run", "store_autoexport_run", json!({})),
    ]);
}

#[test]
fn bibliography_actions_reject_ambiguous_or_open_inputs() {
    rejected(&[
        ("library.bibliography.copy", json!({"ids":["s"]})),
        ("library.bibliography.export", json!({"scope":{}})),
        (
            "library.bibliography.import",
            json!({"text":"x","dryRun":true}),
        ),
        ("library.citationKey.pattern", json!({"pattern":"[auth]"})),
        ("library.citationKey.setPattern", json!({})),
        ("library.citationKey.pin", json!({"id":"s"})),
        ("library.autoExport.save", json!({})),
        ("library.autoExport.run", json!({"id":3})),
    ]);
}
