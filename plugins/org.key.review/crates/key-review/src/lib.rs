// Systematic reviews and meta-analysis on Key's databases (docs/program/review-v2.md): a
// review is a records database, extraction databases and a risk-of-bias database per tool,
// plus a spec (K2 plugin data) naming them. Risk-of-bias tools are data packages; analyses
// run in Key's engine, the user's R or the user's Python behind one result shape; outputs go
// into documents with a link back.
pub mod analysis;
pub mod dbs;
pub mod extraction;
pub mod outputs;
pub mod prisma;
pub mod records;
pub mod rob;
pub mod spec;
// The meta-analysis engine (checked against metafor).
pub mod conversions;
pub mod dependence;
pub mod linalg;
pub mod meta;
pub mod metareg;
pub mod multilevel;
pub mod pubbias;
pub mod sensitivity;
pub mod stats;

/// The review plugin in a workspace host (org.key.review's typed actions).
pub mod host;
pub use host::Review;

key_plugin::register! {
    id: "org.key.review",
    manifest: "../../../manifest.json",
    commands: ["review_"],
    start: Review::start,
    actions: {
        "review.list" => "review_list",
        "review.create" => "review_create",
        "review.get" => "review_get",
        "review.update" => "review_update",
        "review.delete" => "review_delete",
        "review.search.import" => "review_search_import",
        "review.records.add" => "review_records_add",
        "review.records.addFromLibrary" => "review_records_add_from_library",
        "review.records.retrieval" => "review_records_retrieval",
        "review.decide" => "review_decide",
        "review.resolve" => "review_resolve",
        "review.conflicts" => "review_conflicts",
        "review.history" => "review_history",
        "review.prisma" => "review_prisma",
        "review.extraction.create" => "review_extraction_create",
        "review.extraction.include" => "review_extraction_include",
        "review.analysis.save" => "review_analysis_save",
        "review.analysis.input" => "review_analysis_input",
        "review.analysis.export" => "review_analysis_export",
        "review.analysis.run" => "review_analysis_run",
        "review.analysis.poll" => "review_analysis_poll",
        "review.analysis.cancel" => "review_analysis_cancel",
        "review.analysis.result" => "review_analysis_result",
        "review.runtime.detect" => "review_runtime_detect",
        "review.runtime.prepare" => "review_runtime_prepare",
        "review.grade" => "review_grade",
        "review.rob.tools" => "review_rob_tools",
        "review.rob.tool" => "review_rob_tool",
        "review.rob.setup" => "review_rob_setup",
        "review.rob.answer" => "review_rob_answer",
        "review.rob.judge" => "review_rob_judge",
        "review.rob.assessments" => "review_rob_assessments",
        "review.rob.report" => "review_rob_report",
        "review.output.render" => "review_output_render",
        "review.output.insert" => "review_output_insert",
        "review.output.refresh" => "review_output_refresh",
        "review.output.snippet" => "review_output_snippet",
    },
}

#[cfg(test)]
mod tests;
