//! Source analysis reads and scheduling retain the existing store/indexer handlers.
use crate::desktop::{Definition, input, spec};
use serde_json::json;

input!(Options, options, "store_analysis_options", { layout_model: Option<bool>, reanalyze_outdated: Option<bool>, });
input!(Report, report, "store_analysis", { id: String, });
input!(Markdown, markdown, "store_markdown", { id: String, });
input!(Reanalyze, reanalyze, "store_reanalyze", { id: String, });

pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    let id = json!({"id":string});
    let optional_bool = json!({"type":["boolean","null"]});
    vec![
        Definition {
            spec: spec(
                "library.analysis.options",
                "Read or update analysis options",
                "Read the current layout-engine choice and outdated PDF count; explicit layoutModel changes the existing indexer option and reanalyzeOutdated=true queues outdated PDFs through its existing worker. Omitted/null flags retain current behavior.",
                true,
                json!({"layoutModel":optional_bool,"reanalyzeOutdated":optional_bool}),
                &[],
                json!({"type":"object","properties":{"layoutModel":{"type":"boolean"},"outdated":{"type":"integer","minimum":0}},"required":["layoutModel","outdated"]}),
            ),
            command: "store_analysis_options",
            prepare: options,
        },
        Definition {
            spec: spec(
                "library.source.analysis",
                "Read source analysis",
                "Read one explicit source's existing analysis, bibliography, citations, sections, layout-model state and indexing job without starting analysis.",
                false,
                id.clone(),
                &["id"],
                json!({"type":"object","properties":{
                    "analysis":{"type":["object","null"]},"references":{"type":"array"},"citations":{"type":"array"},"sections":{"type":"array"},
                    "layoutModel":{"type":"boolean"},"layoutModelState":string,"indexStatus":{"type":["string","null"]},"job":{"type":["object","null"]}
                },"required":["analysis","references","citations","sections","layoutModel","layoutModelState","indexStatus","job"]}),
            ),
            command: "store_analysis",
            prepare: report,
        },
        Definition {
            spec: spec(
                "library.source.markdown",
                "Read analyzed source text",
                "Read one explicit source's stored Markdown; null when analysis has not stored it.",
                false,
                id.clone(),
                &["id"],
                json!({"type":["string","null"]}),
            ),
            command: "store_markdown",
            prepare: markdown,
        },
        Definition {
            spec: spec(
                "library.source.reanalyze",
                "Queue source reanalysis",
                "Clear the explicit source's existing analysis, references and citations, queue it for indexing and focus its reference worker through the existing handler. The legacy handler also returns true for a missing id.",
                true,
                id,
                &["id"],
                json!({"type":"boolean"}),
            ),
            command: "store_reanalyze",
            prepare: reanalyze,
        },
    ]
}
