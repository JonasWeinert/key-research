// Systematic reviews (docs/review-design.md): an append-only event log per review in its own
// SQLite file, derived state for screening, PRISMA 2020 counts, extraction, exports and
// meta-analysis. The desktop host exposes it as `review_*` commands.
pub mod ai;
pub mod derive;
pub mod events;
pub mod export;
pub mod import;
pub mod library_sync;
pub mod logic;
pub mod meta;
pub mod model;
pub mod ops;
pub mod prisma;
pub mod records;
pub mod rules;
pub mod selection;
pub mod stats;
pub mod store;
pub mod templates;
pub mod views;
// std-A: reporting (PRISMA 2020 checklist, protocol, PRISMA-S search report)
pub mod checklist;
pub mod protocol_doc;
pub mod report_text;
pub mod reporting;
pub mod reporting_hooks;
pub mod search_report;
// std-C: risk of bias, certainty of evidence (GRADE) and their host commands.
pub mod certainty;
pub mod grade;
pub mod rob;
// end std-C

// std-B: citation chasing, AI-use audit, conduct checks, extraction pilots and contacts.
pub mod ai_audit;
pub mod chasing;
pub mod conduct;
pub mod xpilot;
// std-D: advanced synthesis and interop.
pub mod conversions;
pub mod dependence;
pub mod interop;
pub mod linalg;
pub mod metareg;
pub mod migrate;
pub mod multilevel;
pub mod pubbias;
pub mod revman;
pub mod rscript;
pub mod sensitivity;
pub mod synthesis;
// std-D end.

pub use ops::{Library, NoLibrary};
pub use store::Reviews;

/// The review plugin in a workspace host (org.key.review's commands and typed actions).
pub mod host;
pub use host::Review;

key_plugin::register! {
    id: "org.key.review",
    manifest: "../../../manifest.json",
    commands: ["review_", "library_journal_step"],
    start: Review::start,
    actions: {
        "library.review.list" => "review_list",
        "library.review.create" => "review_create",
        "library.review.importReview" => "review_import_review",
        "library.review.lookup" => "review_lookup",
        "library.review.linksForSource" => "review_links_for_source",
        "library.review.linkSuggestionsForSource" => "review_link_suggestions_for_source",
        "library.review.get" => "review_get",
        "library.review.stamp" => "review_stamp",
        "library.review.rename" => "review_rename",
        "library.review.archive" => "review_archive",
        "library.review.delete" => "review_delete",
        "library.review.teamSave" => "review_team_save",
        "library.review.protocolImpact" => "review_protocol_impact",
        "library.review.protocolSave" => "review_protocol_save",
        "library.review.templateRead" => "review_template_read",
        "library.review.formTemplates" => "review_form_templates",
        "library.review.criteriaSuggestions" => "review_criteria_suggestions",
        "library.review.previewFile" => "review_preview_file",
        "library.review.importFile" => "review_import_file",
        "library.review.importLibrary" => "review_import_library",
        "library.review.importInbox" => "review_import_inbox",
        "library.review.dbRuns" => "review_db_runs",
        "library.review.importDbRun" => "review_import_db_run",
        "library.review.searchSave" => "review_search_save",
        "library.review.importRecords" => "review_import_records",
        "library.review.batchRemove" => "review_batch_remove",
        "library.review.batchOrigin" => "review_batch_origin",
        "library.review.recordOrigin" => "review_record_origin",
        "library.review.pairs" => "review_pairs",
        "library.review.pairResolve" => "review_pair_resolve",
        "library.review.duplicates" => "review_duplicates",
        "library.review.records" => "review_records",
        "library.review.queue" => "review_queue",
        "library.review.record" => "review_record",
        "library.review.recordsRemove" => "review_records_remove",
        "library.review.recordEdit" => "review_record_edit",
        "library.review.studyLink" => "review_study_link",
        "library.review.fillMissing" => "review_fill_missing",
        "library.review.enrich" => "review_enrich",
        "library.review.decide" => "review_decide",
        "library.review.undo" => "review_undo",
        "library.review.retract" => "review_retract",
        "library.review.resolve" => "review_resolve",
        "library.review.reopen" => "review_reopen",
        "library.review.note" => "review_note",
        "library.review.labels" => "review_labels",
        "library.review.flagsClear" => "review_flags_clear",
        "library.review.pilotCreate" => "review_pilot_create",
        "library.review.pilotSet" => "review_pilot_set",
        "library.review.assign" => "review_assign",
        "library.review.agreement" => "review_agreement",
        "library.review.prisma" => "review_prisma",
        "library.review.audit" => "review_audit",
        "library.review.fulltext" => "review_fulltext",
        "library.review.fulltexts" => "review_fulltexts",
        "library.review.fulltextMatch" => "review_fulltext_match",
        "library.review.fulltextCsvRead" => "review_fulltext_csv_read",
        "library.review.fulltextAttach" => "review_fulltext_attach",
        "library.review.fulltextDetach" => "review_fulltext_detach",
        "library.review.fulltextInfo" => "review_fulltext_info",
        "library.review.fulltextToLibrary" => "review_fulltext_to_library",
        "library.review.fulltextCheck" => "review_fulltext_check",
        "library.review.fulltextReconcile" => "review_fulltext_reconcile",
        "library.review.linkLibrary" => "review_link_library",
        "library.review.linksRefresh" => "review_links_refresh",
        "library.review.linkChanges" => "review_link_changes",
        "library.review.linkDiff" => "review_link_diff",
        "library.review.linkPending" => "review_link_pending",
        "library.review.linkTake" => "review_link_take",
        "library.review.linkSuggestions" => "review_link_suggestions",
        "library.review.linkConfirm" => "review_link_confirm",
        "library.review.linkReject" => "review_link_reject",
        "library.review.linkUnlink" => "review_link_unlink",
        "library.review.linkUndo" => "review_link_undo",
        "library.review.highlights" => "review_highlights",
        "library.review.highlightsApply" => "review_highlights_apply",
        "library.review.highlightsCarry" => "review_highlights_carry",
        "library.review.studies" => "review_studies",
        "library.review.extraction" => "review_extraction",
        "library.review.extract" => "review_extract",
        "library.review.completeForm" => "review_complete_form",
        "library.review.formPreview" => "review_form_preview",
        "library.review.selectionTargets" => "review_selection_targets",
        "library.review.parseSelection" => "review_parse_selection",
        "library.review.xpilotCreate" => "review_xpilot_create",
        "library.review.xpilotClose" => "review_xpilot_close",
        "library.review.xpilots" => "review_xpilots",
        "library.review.contacts" => "review_contacts",
        "library.review.contactSave" => "review_contact_save",
        "library.review.outcomes" => "review_outcomes",
        "library.review.analyse" => "review_analyse",
        "library.review.analysisSave" => "review_analysis_save",
        "library.review.moderators" => "review_moderators",
        "library.review.synthesis" => "review_synthesis",
        "library.review.convert" => "review_convert",
        "library.review.conversionKinds" => "review_conversion_kinds",
        "library.review.exportR" => "review_export_r",
        "library.review.revmanExport" => "review_revman_export",
        "library.review.studiesExport" => "review_studies_export",
        "library.review.bundle" => "review_bundle",
        "library.review.migratePreview" => "review_migrate_preview",
        "library.review.migrate" => "review_migrate",
        "library.review.export" => "review_export",
        "library.review.robTools" => "review_rob_tools",
        "library.review.robToolSave" => "review_rob_tool_save",
        "library.review.robToolDelete" => "review_rob_tool_delete",
        "library.review.robSetup" => "review_rob_setup",
        "library.review.robStudy" => "review_rob_study",
        "library.review.robOverview" => "review_rob_overview",
        "library.review.robAssessment" => "review_rob_assessment",
        "library.review.robAnswer" => "review_rob_answer",
        "library.review.robEvidence" => "review_rob_evidence",
        "library.review.robComplete" => "review_rob_complete",
        "library.review.robFinal" => "review_rob_final",
        "library.review.robMigrate" => "review_rob_migrate",
        "library.review.robPlots" => "review_rob_plots",
        "library.review.robAnalyse" => "review_rob_analyse",
        "library.review.gradeOverview" => "review_grade_overview",
        "library.review.gradeOutcome" => "review_grade_outcome",
        "library.review.gradePreview" => "review_grade_preview",
        "library.review.gradeSet" => "review_grade_set",
        "library.review.gradeDelete" => "review_grade_delete",
        "library.review.gradeOrder" => "review_grade_order",
        "library.review.gradeSof" => "review_grade_sof",
        "library.review.chaseView" => "review_chase_view",
        "library.review.chaseStart" => "review_chase_start",
        "library.review.chaseStatus" => "review_chase_status",
        "library.review.chaseCancel" => "review_chase_cancel",
        "library.review.chaseImport" => "review_chase_import",
        "library.review.aiUse" => "review_ai_use",
        "library.review.aiAuditDraw" => "review_ai_audit_draw",
        "library.review.aiAuditClose" => "review_ai_audit_close",
        "library.review.conduct" => "review_conduct",
        "library.review.conductDismiss" => "review_conduct_dismiss",
        "library.review.conductRetractions" => "review_conduct_retractions",
        "library.review.checklist" => "review_checklist",
        "library.review.checklistNote" => "review_checklist_note",
        "library.review.protocolDoc" => "review_protocol_doc",
        "library.review.protocolRegister" => "review_protocol_register",
        "library.review.protocolUnregister" => "review_protocol_unregister",
        "library.review.searchReport" => "review_search_report",
        "library.review.searchSource" => "review_search_source",
        "library.review.searchPeerReview" => "review_search_peer_review",
        "library.review.searchPrior" => "review_search_prior",
        "library.review.reportExport" => "review_report_export",
    },
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_records;
#[cfg(test)]
mod tests_library_sync;
// std-B
#[cfg(test)]
mod tests_std_b;
// std-A
#[cfg(test)]
mod tests_reporting;
// std-C
#[cfg(test)]
mod tests_certainty;
#[cfg(test)]
mod tests_interop;
