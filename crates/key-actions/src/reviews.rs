//! Systematic reviews: every review command the app calls, as one typed action each. Each
//! action is named after its host command (`review_decide` is `library.review.decide`), names
//! its workspace and, where the command works on one review, that review explicitly. The
//! envelopes are closed; the original JSON (including omitted and null fields) reaches the
//! existing review handlers unchanged, so their validation, journal and events stay theirs.
//! Results are the handlers' own JSON, described by the review UI's types.
//!
//! Not here: AI screening and extraction suggestions (main asks the AI service between two
//! host calls) and a full text's bytes (a binary reply). They keep their existing paths.
use crate::{
    PreparedCall,
    desktop::{Definition, spec},
};
use serde_json::{Map, Value, json};

/// A field's JSON Schema, and whether an input must carry it.
pub trait Field {
    fn schema() -> Value;
    fn required() -> bool {
        true
    }
}
impl Field for String {
    fn schema() -> Value {
        json!({"type":"string"})
    }
}
impl Field for bool {
    fn schema() -> Value {
        json!({"type":"boolean"})
    }
}
impl Field for f64 {
    fn schema() -> Value {
        json!({"type":"number"})
    }
}
/// Review data the handlers parse themselves (protocols, forms, batches, requests).
impl Field for Value {
    fn schema() -> Value {
        json!({})
    }
}
impl Field for Map<String, Value> {
    fn schema() -> Value {
        json!({"type":"object"})
    }
}
impl<T: Field> Field for Vec<T> {
    fn schema() -> Value {
        json!({"type":"array","items":T::schema()})
    }
}
impl<T: Field> Field for Option<T> {
    fn schema() -> Value {
        let mut schema = T::schema();
        if let Some(kind) = schema.get("type").and_then(Value::as_str) {
            schema["type"] = json!([kind, "null"]);
        }
        schema
    }
    fn required() -> bool {
        false
    }
}

/// `record_ids` → `recordIds`, as serde's camelCase renaming does (raw identifiers too).
fn camel(name: &str) -> String {
    let mut out = String::new();
    let mut upper = false;
    for c in name.trim_start_matches("r#").chars() {
        if c == '_' {
            upper = true;
        } else if upper {
            out.extend(c.to_uppercase());
            upper = false;
        } else {
            out.push(c);
        }
    }
    out
}
/// `review_fulltext_to_library` → `library.review.fulltextToLibrary`.
pub fn action_name(command: &str) -> String {
    format!(
        "library.review.{}",
        camel(command.strip_prefix("review_").unwrap_or(command))
    )
}

macro_rules! reviews {
    ($( $scope:ident $id:ident $command:literal $mutates:literal $title:literal $description:literal { $($field:ident : $ty:ty),* $(,)? } )*) => {
        $(
            #[derive(Debug, serde::Deserialize)]
            #[serde(rename_all = "camelCase", deny_unknown_fields)]
            #[allow(dead_code)]
            pub struct $id {
                pub workspace_id: crate::WorkspaceId,
                $(pub $field: $ty,)*
            }
            impl $id {
                pub fn prepare(mut params: Value) -> Result<PreparedCall, String> {
                    let input: $id = serde_json::from_value(params.clone()).map_err(|e| e.to_string())?;
                    params.as_object_mut().unwrap().remove("workspaceId");
                    Ok(PreparedCall::new(input.workspace_id, $command, params))
                }
                fn fields() -> Vec<(String, Value, bool)> {
                    vec![$((camel(stringify!($field)), <$ty as Field>::schema(), <$ty as Field>::required()),)*]
                }
            }
        )*
        pub(crate) fn definitions() -> Vec<Definition> {
            vec![$( definition(stringify!($scope), $command, $mutates, $title, $description, $id::fields(), $id::prepare), )*]
        }
    };
}

fn definition(
    scope: &str,
    command: &'static str,
    mutates: bool,
    title: &str,
    description: &str,
    fields: Vec<(String, Value, bool)>,
    prepare: fn(Value) -> Result<PreparedCall, String>,
) -> Definition {
    let mut properties = Map::new();
    let mut required = Vec::new();
    let scoped = scope == "review";
    let suffix = if scoped {
        " The review is named by its explicit reviewId."
    } else {
        ""
    };
    for (name, schema, needed) in &fields {
        properties.insert(name.clone(), schema.clone());
        if *needed {
            required.push(name.as_str());
        }
    }
    let description = format!("{description}{suffix}");
    Definition {
        spec: spec(
            &action_name(command),
            title,
            &description,
            mutates,
            Value::Object(properties),
            &required,
            json!({}),
        ),
        command,
        prepare,
    }
}

reviews! {
    // ── Reviews and their setup ───────────────────────────────────────────
    workspace List "review_list" false "List reviews" "List the workspace's reviews with their record and screening counts." {}
    workspace Create "review_create" true "Create a review" "Create a review owned by the named person, optionally from a protocol template; answers its id and the owner's actor id." { name: String, owner_name: String, template: Option<String> }
    workspace ImportReview "review_import_review" true "Import a review" "Create a review from an exported review file's text." { text: String }
    workspace Lookup "review_lookup" false "Look up a record's metadata" "Look a DOI or PubMed id up for a review record's details; null when nothing is found." { doi: String, pmid: String }
    workspace LinksForSource "review_links_for_source" false "List a source's review records" "List the review records linked to an explicit library source." { source_id: String }
    workspace LinkSuggestionsForSource "review_link_suggestions_for_source" false "List likely review records for a source" "List review records that may be an explicit library source, to confirm or reject." { source_id: String }
    review Get "review_get" false "Read a review" "Read a review's summary as a viewer sees it." { review_id: String, viewer: String }
    review Stamp "review_stamp" false "Read a review's change stamp" "Read how many events a review has and its latest, to tell whether it changed elsewhere." { review_id: String }
    review Rename "review_rename" true "Rename a review" "Rename a review." { review_id: String, name: String, actor: String }
    review Archive "review_archive" true "Archive a review" "Archive or restore a review." { review_id: String, archived: bool, actor: String }
    review Delete "review_delete" true "Delete a review" "Delete a review." { review_id: String }
    review TeamSave "review_team_save" true "Save a review's team" "Replace a review's team members and roles." { review_id: String, members: Vec<Value>, actor: String }
    review ProtocolImpact "review_protocol_impact" false "Preview a protocol change" "Report what saving a protocol would change: a new version and how many decisions it affects." { review_id: String, protocol: Value }
    review ProtocolSave "review_protocol_save" true "Save a review's protocol" "Save a protocol, as a new version when screening has begun, optionally flagging decisions to screen again." { review_id: String, protocol: Value, note: String, actor: String, rescreen: bool }
    review TemplateRead "review_template_read" false "Read a protocol template" "Parse a protocol template's text." { review_id: String, text: String }
    review FormTemplates "review_form_templates" false "List form templates" "List the extraction form templates." { review_id: String }
    review CriteriaSuggestions "review_criteria_suggestions" false "Suggest eligibility criteria" "Suggest criteria for a question, one per element of its framework." { review_id: String, question: Value }
    // ── Records in ────────────────────────────────────────────────────────
    review PreviewFile "review_preview_file" false "Preview a records file" "Read a records file's format, count and first records without importing it." { review_id: String, text: String, file_name: String }
    review ImportFile "review_import_file" true "Import a records file" "Import a records file's records as a batch." { review_id: String, text: String, file_name: String, batch: Value, actor: String }
    review ImportLibrary "review_import_library" true "Import library sources" "Import library sources, by ids or a library query, as a batch." { review_id: String, ids: Option<Vec<String>>, query: Option<Value>, batch: Value, actor: String }
    review ImportInbox "review_import_inbox" true "Import Inbox items" "Import Inbox items as a batch." { review_id: String, ids: Vec<String>, batch: Value, actor: String }
    review DbRuns "review_db_runs" false "List database search runs" "List recent database search runs to import from." { review_id: String, limit: f64 }
    review ImportDbRun "review_import_db_run" true "Import a database search run" "Import a database search run's works (all, or the given work keys) as a batch." { review_id: String, run_id: String, batch: Value, actor: String, keys: Option<Vec<String>>, search_id: Option<String>, only_new: Option<bool> }
    review SearchSave "review_search_save" true "Save a search" "Record a search strategy with the review." { review_id: String, search: Value, actor: String }
    review ImportRecords "review_import_records" true "Import records" "Import records given as metadata as a batch." { review_id: String, records: Vec<Value>, batch: Value, actor: String }
    review BatchRemove "review_batch_remove" true "Remove a batch" "Remove an imported batch's records." { review_id: String, batch_id: String, actor: String }
    review BatchOrigin "review_batch_origin" true "Set a batch's origin" "Set where a batch came from (group and name)." { review_id: String, batch_id: String, group: String, name: String, actor: String }
    review RecordOrigin "review_record_origin" true "Set records' origin" "Set where records came from; an empty group clears it." { review_id: String, record_ids: Vec<String>, group: String, name: String, actor: String }
    // ── Duplicates and records ────────────────────────────────────────────
    review Pairs "review_pairs" false "List possible duplicates" "List pairs of records that may be duplicates, a page at a time." { review_id: String, offset: f64, limit: f64 }
    review PairResolve "review_pair_resolve" true "Resolve a duplicate pair" "Mark a pair as duplicates (keeping one), distinct, or restore it." { review_id: String, a: String, b: String, choice: String, keep: Option<String>, actor: String }
    review Duplicates "review_duplicates" false "Read duplicate groups" "Read the groups of duplicates and how many pairs remain to check." { review_id: String }
    review Records "review_records" false "List records" "List records matching a query as a viewer sees them." { review_id: String, query: Value, viewer: String }
    review Queue "review_queue" false "Read a screening queue" "List the record ids a viewer has to screen at a stage." { review_id: String, stage: String, viewer: String, filter: String }
    review Record "review_record" false "Read a record" "Read one record at a stage as a viewer sees it." { review_id: String, record_id: String, stage: String, viewer: String }
    review RecordsRemove "review_records_remove" true "Remove or restore records" "Remove records from the review with a reason, or restore them." { review_id: String, record_ids: Vec<String>, removed: bool, reason: String, actor: String }
    review RecordEdit "review_record_edit" true "Edit a record" "Edit a record's metadata fields." { review_id: String, record_id: String, fields: Value, actor: String }
    review StudyLink "review_study_link" true "Link a record to its study" "Mark a record as a report of another record's study, or unlink it with null." { review_id: String, record_id: String, study_of: Option<String>, actor: String }
    review FillMissing "review_fill_missing" true "Fill missing details" "Fill records' missing details from their duplicates and the library." { review_id: String, actor: String }
    review Enrich "review_enrich" true "Enrich a record" "Fill a record's fields from a lookup, optionally replacing what it has." { review_id: String, record_id: String, fields: Value, from: String, actor: String, replace: bool }
    // ── Screening ─────────────────────────────────────────────────────────
    review Decide "review_decide" true "Decide records" "Record a screening decision on records at a stage, with reasons, a note and evidence." { review_id: String, record_ids: Vec<String>, stage: String, value: String, reasons: Vec<String>, other: String, note: String, evidence: Vec<Value>, actor: String }
    review Undo "review_undo" true "Undo in a review" "Undo the latest decision or link change made in the review." { review_id: String, actor: String }
    review Retract "review_retract" true "Retract a decision" "Retract one decision event of a record." { review_id: String, record_id: String, event_id: String, actor: String }
    review Resolve "review_resolve" true "Resolve a conflict" "Resolve reviewers' conflicting decisions on a record at a stage." { review_id: String, record_id: String, stage: String, value: String, reasons: Vec<String>, other: String, note: String, actor: String }
    review Reopen "review_reopen" true "Reopen a record" "Reopen a record's resolved decision at a stage." { review_id: String, record_id: String, stage: String, actor: String }
    review Note "review_note" true "Write a record note" "Add a note to a record, or replace one by its id." { review_id: String, record_id: String, text: String, note_id: Option<String>, actor: String }
    review Labels "review_labels" true "Label records" "Add and remove labels on records." { review_id: String, record_ids: Vec<String>, add: Vec<String>, remove: Vec<String>, actor: String }
    review FlagsClear "review_flags_clear" true "Clear records' flags" "Clear records' flags at a stage." { review_id: String, record_ids: Vec<String>, stage: String, actor: String }
    review PilotCreate "review_pilot_create" true "Create a screening pilot" "Draw a screening pilot of a size for reviewers at a stage." { review_id: String, stage: String, size: f64, reviewers: Vec<String>, name: String, actor: String }
    review PilotSet "review_pilot_set" true "Open or close a pilot" "Open or close a screening pilot." { review_id: String, pilot_id: String, open: bool, actor: String }
    review Assign "review_assign" true "Assign screening" "Assign a stage's records to everyone or split them by share, with a double-screened percentage." { review_id: String, stage: String, mode: String, reviewers: Vec<Value>, double: f64, actor: String }
    review Agreement "review_agreement" false "Read agreement" "Read reviewers' agreement at a stage, optionally within a pilot." { review_id: String, stage: String, pilot_id: Option<String> }
    review Prisma "review_prisma" false "Read the PRISMA counts" "Read the PRISMA flow counts." { review_id: String }
    review Audit "review_audit" false "Read the review's history" "Read the review's audit events, a page at a time." { review_id: String, offset: f64, limit: f64 }
    // ── Full texts ────────────────────────────────────────────────────────
    review Fulltext "review_fulltext" true "Set a full text's status" "Set a record's full-text status or reason, or link a library source as its full text." { review_id: String, record_id: String, status: Option<String>, reason: Option<String>, source_id: Option<String>, actor: String }
    review Fulltexts "review_fulltexts" false "List full texts" "List records' full texts with what is still needed." { review_id: String }
    review FulltextMatch "review_fulltext_match" false "Match dropped files" "Propose which records dropped files are the full texts of." { review_id: String, files: Vec<Value> }
    review FulltextCsvRead "review_fulltext_csv_read" false "Read a full-text list" "Read a CSV that names records' full-text files." { review_id: String, text: String, files: Vec<Value> }
    review FulltextAttach "review_fulltext_attach" true "Attach a full text" "Attach a file as a record's full text (sharing it with a linked source)." { review_id: String, record_id: String, path: String, name: String, origin: String, owned_temp: bool, actor: String }
    review FulltextDetach "review_fulltext_detach" true "Detach a full text" "Detach a record's full text." { review_id: String, record_id: String, actor: String }
    review FulltextInfo "review_fulltext_info" false "Read a full text's file" "Read where a record's full text is, its type and whether it exists." { review_id: String, record_id: String }
    review FulltextToLibrary "review_fulltext_to_library" true "Add a full text to the library" "Add a record's full text to the library as a source linked to it." { review_id: String, record_id: String, actor: String }
    review FulltextCheck "review_fulltext_check" false "Check a PDF against a record" "Check whether a found PDF is the record's work, another record's or unknown." { review_id: String, record_id: String, file: Value }
    review FulltextReconcile "review_fulltext_reconcile" true "Reconcile a shared full text" "Settle a full text that differs between a record and its linked source by the chosen side." { review_id: String, record_id: String, choice: String, actor: String }
    // ── Library links ─────────────────────────────────────────────────────
    review LinkLibrary "review_link_library" true "Link records to the library" "Link records to library sources, adding them where needed." { review_id: String, record_ids: Vec<String>, actor: String }
    review LinksRefresh "review_links_refresh" true "Refresh library links" "Link records to the library sources that are the same work and report conflicts." { review_id: String, actor: String }
    review LinkChanges "review_link_changes" false "Read linked changes" "Read which linked records' sources changed since a stamp." { review_id: String, since: f64 }
    review LinkDiff "review_link_diff" false "Compare a linked record" "Compare a record's details with its linked source's; null when it is not linked." { review_id: String, record_id: String }
    review LinkPending "review_link_pending" false "Count linked differences" "Count each linked record's differences from its source." { review_id: String }
    review LinkTake "review_link_take" true "Take linked details" "Take chosen fields from a record or its linked source into the other." { review_id: String, record_id: String, fields: Vec<Value>, origin: String, actor: String }
    review LinkSuggestions "review_link_suggestions" false "List likely library links" "List records likely in the library already, to confirm." { review_id: String }
    review LinkConfirm "review_link_confirm" true "Confirm a library link" "Confirm that a record is a library source." { review_id: String, record_id: String, source_id: String, origin: String, actor: String }
    review LinkReject "review_link_reject" true "Reject a library link" "Reject a suggestion that a record is a library source." { review_id: String, record_id: String, source_id: String, origin: String, actor: String }
    review LinkUnlink "review_link_unlink" true "Unlink a record" "Unlink a record from its library source." { review_id: String, record_id: String, origin: String, actor: String }
    review LinkUndo "review_link_undo" true "Undo a link change" "Undo (or redo) the latest link change." { review_id: String, actor: String, redo: bool }
    review Highlights "review_highlights" false "Read a record's highlights" "Read the highlights on a record's full text." { review_id: String, record_id: String }
    review HighlightsApply "review_highlights_apply" true "Save a record's highlights" "Save and delete highlights on a record's full text." { review_id: String, record_id: String, upserts: Vec<Value>, deleted: Vec<String>, actor: String }
    review HighlightsCarry "review_highlights_carry" true "Carry highlights across a link" "Copy a record's highlights to its linked source, or take them back." { review_id: String, record_id: String, carry: bool, actor: String }
    // ── Extraction ────────────────────────────────────────────────────────
    review Studies "review_studies" false "List studies" "List the included studies as a viewer sees them." { review_id: String, viewer: String }
    review Extraction "review_extraction" false "Read a record's extraction" "Read a record's forms and answers as a viewer sees them." { review_id: String, record_id: String, viewer: String }
    review Extract "review_extract" true "Answer a form field" "Record an answer to a form field, with its quote, page and place in the full text." { review_id: String, record_id: String, form_id: String, field_id: String, value: Option<Value>, quote: Option<String>, page: Option<f64>, source_id: Option<String>, source_pos: Option<Value>, suggested: Option<bool>, r#final: Option<bool>, actor: String }
    review CompleteForm "review_complete_form" true "Complete a form" "Mark a record's form complete." { review_id: String, record_id: String, form_id: String, actor: String }
    review FormPreview "review_form_preview" false "Preview a form" "Read which of a form's fields show for answers." { review_id: String, form: Value, answers: Value }
    review SelectionTargets "review_selection_targets" false "Place a selected passage" "Suggest the form fields a selected passage can fill." { review_id: String, text: String, forms: Vec<Value>, values: Value, focus: Option<Value> }
    review ParseSelection "review_parse_selection" false "Read numbers in a passage" "Read the numbers, estimates and intervals in a selected passage." { review_id: String, text: String }
    review XpilotCreate "review_xpilot_create" true "Create an extraction pilot" "Draw an extraction pilot of a size for extractors and forms." { review_id: String, size: f64, extractors: Vec<String>, form_ids: Vec<String>, actor: String }
    review XpilotClose "review_xpilot_close" true "Close an extraction pilot" "Close an extraction pilot, as piloted or not." { review_id: String, pilot_id: String, piloted: bool, actor: String }
    review Xpilots "review_xpilots" false "List extraction pilots" "List extraction pilots and their agreement." { review_id: String }
    review Contacts "review_contacts" false "List study contacts" "List contacts with study authors, for one record or all." { review_id: String, record_id: Option<String> }
    review ContactSave "review_contact_save" true "Save a study contact" "Save a contact with a study's authors." { review_id: String, contact: Value, actor: String }
    // ── Analysis and synthesis ────────────────────────────────────────────
    review Outcomes "review_outcomes" false "List outcomes" "List extracted outcomes with their timepoints and study counts." { review_id: String }
    review Analyse "review_analyse" false "Run a meta-analysis" "Pool an outcome's studies with the requested options." { review_id: String, request: Value }
    review AnalysisSave "review_analysis_save" true "Save an analysis" "Save an analysis specification with the review." { review_id: String, analysis: Value, actor: String }
    review Moderators "review_moderators" false "List moderators" "List the study characteristics usable as moderators." { review_id: String }
    review Synthesis "review_synthesis" false "Run a synthesis" "Run an advanced synthesis (meta-regression, sensitivity) on a request." { review_id: String, request: Value }
    review Convert "review_convert" false "Convert an effect" "Convert reported statistics into an effect size." { review_id: String, request: Value }
    review ConversionKinds "review_conversion_kinds" false "List conversions" "List the effect-size conversions and their inputs." { review_id: String }
    review ExportR "review_export_r" false "Export an R script" "Export an analysis as an R project." { review_id: String, spec: Value }
    review RevmanExport "review_revman_export" false "Export to RevMan" "Export the review for RevMan, with its problems." { review_id: String }
    review StudiesExport "review_studies_export" false "Export studies" "Export included, excluded or all studies as RIS, BibTeX or CSV." { review_id: String, format: String, which: String }
    review Bundle "review_bundle" false "Export a review bundle" "Export the review with its plots and current analysis, optionally anonymised." { review_id: String, viewer: String, plots: Value, current: Option<Value>, anonymise: bool }
    review MigratePreview "review_migrate_preview" false "Preview a migration" "Read another tool's export before migrating it." { review_id: String, text: String }
    review Migrate "review_migrate" true "Migrate from another tool" "Migrate records and decisions from another tool's export with a field mapping." { review_id: String, text: String, mapping: Value, actor: String }
    review Export "review_export" false "Export the review" "Export a review file of a kind as a viewer sees it." { review_id: String, kind: String, viewer: String }
    // ── Risk of bias and certainty ────────────────────────────────────────
    review RobTools "review_rob_tools" false "List risk-of-bias tools" "List the review's risk-of-bias tools, the shipped ones and a blank one." { review_id: String }
    review RobToolSave "review_rob_tool_save" true "Save a risk-of-bias tool" "Save a risk-of-bias tool." { review_id: String, tool: Value, actor: String }
    review RobToolDelete "review_rob_tool_delete" true "Delete a risk-of-bias tool" "Delete a risk-of-bias tool." { review_id: String, tool_id: String, actor: String }
    review RobSetup "review_rob_setup" true "Set up risk of bias" "Set the risk-of-bias tool, assessors and blinding." { review_id: String, setup: Value, actor: String }
    review RobStudy "review_rob_study" true "Plan a study's assessment" "Set a study's risk-of-bias tool and results to assess." { review_id: String, study_id: String, plan: Value, actor: String }
    review RobOverview "review_rob_overview" false "Read the risk-of-bias overview" "Read every study's risk-of-bias assessments as a viewer sees them." { review_id: String, viewer: String }
    review RobAssessment "review_rob_assessment" false "Read an assessment" "Read a study result's risk-of-bias assessment as a viewer sees it." { review_id: String, study_id: String, result: String, viewer: String }
    review RobAnswer "review_rob_answer" true "Answer a signalling question" "Answer a domain's signalling question (or the domain) for a study result." { review_id: String, study_id: String, result: String, domain: String, question: Option<String>, value: String, actor: String, reason: Option<String>, support: Option<String> }
    review RobEvidence "review_rob_evidence" true "Save assessment evidence" "Save or remove a quote supporting a domain's judgement." { review_id: String, study_id: String, result: String, evidence: Value, removed: bool, actor: String }
    review RobComplete "review_rob_complete" true "Complete an assessment" "Mark a study result's assessment complete or not." { review_id: String, study_id: String, result: String, complete: bool, actor: String }
    review RobFinal "review_rob_final" true "Set a final judgement" "Set a domain's consensus judgement with a note." { review_id: String, study_id: String, result: String, domain: String, value: String, note: String, actor: String }
    review RobMigrate "review_rob_migrate" true "Migrate old assessments" "Move earlier risk-of-bias assessments to the current model." { review_id: String, actor: String }
    review RobPlots "review_rob_plots" false "Read risk-of-bias plots" "Read the traffic-light and summary plots for a tool and result." { review_id: String, tool_id: String, result: Option<String>, options: Option<Value> }
    review RobAnalyse "review_rob_analyse" false "Analyse by risk of bias" "Pool an outcome by risk of bias (subgroups or restriction)." { review_id: String, outcome: String, timepoint: String, options: Value, subgroups: bool, mode: String }
    review GradeOverview "review_grade_overview" false "List certainty ratings" "List outcomes with their GRADE certainty ratings." { review_id: String }
    review GradeOutcome "review_grade_outcome" false "Read an outcome's rating" "Read one outcome's GRADE rating and its evidence." { review_id: String, key: String }
    review GradePreview "review_grade_preview" false "Preview a rating" "Read the certainty a GRADE rating would give." { review_id: String, rating: Value }
    review GradeSet "review_grade_set" true "Save a rating" "Save an outcome's GRADE rating." { review_id: String, rating: Value, actor: String }
    review GradeDelete "review_grade_delete" true "Delete a rating" "Delete an outcome's GRADE rating." { review_id: String, key: String, actor: String }
    review GradeOrder "review_grade_order" true "Order ratings" "Set the order of outcomes in the summary of findings." { review_id: String, order: Vec<String>, actor: String }
    review GradeSof "review_grade_sof" false "Read the summary of findings" "Read the summary-of-findings table." { review_id: String }
    // ── Conduct: citation chasing, AI use and checks ───────────────────────
    review ChaseView "review_chase_view" false "Read citation chasing" "Read citation-chasing rounds and seeds." { review_id: String }
    review ChaseStart "review_chase_start" true "Start citation chasing" "Start chasing citations from seed records, backward, forward or both." { review_id: String, seed_ids: Vec<String>, direction: String }
    review ChaseStatus "review_chase_status" false "Read a chasing job" "Read a citation-chasing job's progress." { review_id: String, job_id: String }
    review ChaseCancel "review_chase_cancel" true "Cancel citation chasing" "Cancel a citation-chasing job." { review_id: String, job_id: String }
    review ChaseImport "review_chase_import" true "Import chased records" "Import a finished chasing job's works as a round." { review_id: String, job_id: String, order_by_links: bool, actor: String }
    review AiUse "review_ai_use" false "Read AI use" "Read the log of AI suggestions and audits." { review_id: String }
    review AiAuditDraw "review_ai_audit_draw" true "Draw an AI audit" "Draw a sample of AI-assisted decisions to check by hand." { review_id: String, task: String, stage: String, percent: f64, minimum: f64, actor: String }
    review AiAuditClose "review_ai_audit_close" true "Close an AI audit" "Close an AI audit." { review_id: String, audit_id: String, actor: String }
    review Conduct "review_conduct" false "Read conduct checks" "Read the review's conduct checks." { review_id: String }
    review ConductDismiss "review_conduct_dismiss" true "Dismiss a conduct check" "Dismiss (or restore) a conduct check with a reason." { review_id: String, check: String, reason: String, dismissed: bool, actor: String }
    review ConductRetractions "review_conduct_retractions" true "Check for retractions" "Check records' DOIs for retractions and flag them." { review_id: String, actor: String }
    // ── Reporting ─────────────────────────────────────────────────────────
    review Checklist "review_checklist" false "Read the reporting checklist" "Read the reporting checklists and their notes." { review_id: String }
    review ChecklistNote "review_checklist_note" true "Write a checklist note" "Write where a checklist item is reported." { review_id: String, list: String, item: String, location: String, text: String, actor: String }
    review ProtocolDoc "review_protocol_doc" false "Read the protocol document" "Read the protocol as a document." { review_id: String }
    review ProtocolRegister "review_protocol_register" true "Register the protocol" "Record the protocol's registration." { review_id: String, registration: Value, actor: String }
    review ProtocolUnregister "review_protocol_unregister" true "Remove the registration" "Remove the protocol's registration." { review_id: String, actor: String }
    review SearchReport "review_search_report" false "Read the search report" "Read the search report: sources, peer review and prior work." { review_id: String }
    review SearchSource "review_search_source" true "Describe a search source" "Save a search source's details." { review_id: String, detail: Value, actor: String }
    review SearchPeerReview "review_search_peer_review" true "Save a search peer review" "Save or delete a search peer-review entry; answers its id." { review_id: String, entry: Value, actor: String }
    review SearchPrior "review_search_prior" true "Save prior work" "Save or delete a prior-work entry; answers its id." { review_id: String, entry: Value, actor: String }
    review ReportExport "review_report_export" false "Export a report" "Export a reporting document of a kind." { review_id: String, kind: String }
}
