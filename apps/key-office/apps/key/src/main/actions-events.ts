/** Shared UI notifications after successful desktop commands. No domain edits live here. */
/** Review commands that only read: everything else changes a review and tells its tabs. */
const REVIEW_READS = new Set([
  "review_list", "review_get", "review_stamp", "review_record", "review_queue", "review_records", "review_pairs", "review_prisma", "review_studies",
  "review_extraction", "review_outcomes", "review_analyse", "review_export", "review_audit", "review_db_runs", "review_preview_file", "review_template_read",
  "review_form_templates", "review_criteria_suggestions", "review_protocol_impact", "review_duplicates", "review_fulltexts", "review_fulltext_match",
  "review_fulltext_csv_read", "review_fulltext_info", "review_fulltext_bytes", "review_parse_selection", "review_form_preview", "review_agreement",
  "review_ai_request", "review_ai_extract_request", "review_lookup",
  // Linked records and the library (reads).
  "review_link_diff", "review_link_pending", "review_link_suggestions", "review_link_suggestions_for_source", "review_link_changes", "review_highlights", "review_reader_follow",
  // std-B: citation searching, AI use, conduct checks, extraction pilots, contacts (reads).
  "review_chase_view", "review_chase_status", "review_chase_start", "review_chase_cancel", "review_ai_use", "review_conduct", "review_xpilots", "review_contacts",
  // std-A: reporting reads
  "review_checklist", "review_protocol_doc", "review_search_report", "review_report_export",
  "review_ai_request", "review_ai_extract_request", "review_fulltext_check", "review_links_for_source",
  // std-C: risk of bias and certainty reads (key_review::certainty::READS).
  "review_rob_tools", "review_rob_overview", "review_rob_assessment", "review_rob_plots", "review_rob_analyse", "review_grade_overview", "review_grade_outcome", "review_grade_preview", "review_grade_sof",
  // std-D: advanced synthesis, conversions and exports.
  "review_moderators", "review_synthesis", "review_convert", "review_conversion_kinds", "review_export_r", "review_revman_export", "review_revman_check",
  "review_studies_export", "review_bundle", "review_migrate_preview",
]);
/** Review commands that may change the library too (a full text shared with a linked source). */
/** Library writes a review linked to a source must hear of (its file, a merge, the trash). */
const LIBRARY_FILE_WRITES = new Set(["store_attach_file", "store_full_text_add", "store_full_text_capture", "store_full_text_primary", "store_full_text_remove", "store_trash", "store_restore", "store_merge_sources", "store_merge_exact", "store_delete"]);
const REVIEW_LIBRARY_WRITES = new Set(["review_fulltext_attach", "review_fulltext_detach", "review_fulltext_reconcile", "review_fulltext_to_library", "review_link_library", "review_links_refresh",
  // Linked records (review_commands/library_sync.rs): confirmed, unlinked, details taken, undone, highlights moved.
  "review_link_take", "review_link_confirm", "review_link_unlink", "review_link_undo", "review_highlights_carry", "review_undo"]);

export function commandNotifications(deps: { emit(name: string, payload?: unknown): void; followSharedFiles(workspaceId: string): unknown }) {
  const { emit, followSharedFiles } = deps;
  return (command: string, args: Record<string, any>, result: any, targetWorkspace: string) => {
  // A review changed: its open tabs (this window or another) read it again.
  if (command.startsWith("review_") && !REVIEW_READS.has(command))
    emit("review-changed", { workspaceId: targetWorkspace, reviewId: args?.reviewId ?? args?.id ?? (result as any)?.reviewId });
  // Linked records share their full text with the library: its views follow.
  if (LIBRARY_FILE_WRITES.has(command)) emit("library-changed");
  // Files added as sources (library.import.files, the Add sheet and drops): every view follows.
  if (command === "store_import_files") emit("library-changed");
  // The library's undo may take back a link change made on a source's page: reviews follow.
  if (command === "store_undo" || command === "store_redo") emit("review-changed", { workspaceId: targetWorkspace });
  // A source's details edited: open reviews with records linked to it compare again.
  if (["store_update", "store_edit", "store_apply_metadata", "store_undo", "store_redo"].includes(command)) emit("source-metadata-changed", { workspaceId: targetWorkspace });
  // A linked pair's shared file replaced: open readers of it follow (host: review_reader_follow).
  if (LIBRARY_FILE_WRITES.has(command) || REVIEW_LIBRARY_WRITES.has(command) || command === "store_undo" || command === "store_redo") void followSharedFiles(targetWorkspace);
  if (REVIEW_LIBRARY_WRITES.has(command) && !(command === "review_links_refresh" && !(result as any)?.linked && !(result as any)?.repointed)) emit("library-changed");
  if (
    [
      "workspace_save_attribute",
      "workspace_delete_attribute",
      "workspace_rename_attribute",
    ].includes(command)
  )
    emit("property-definitions-changed", {
      workspaceId: targetWorkspace,
      name: args?.name,
      newName:
        command === "workspace_rename_attribute"
          ? args?.newName
          : undefined,
    });
  if (
    [
      "workspace_save_record",
      "store_database_create",
      "workspace_save_entry",
      "workspace_set_project_membership",
      "store_tag_apply",
      "store_tag_apply_many",
      "store_tag_restore",
      // Journaled too: ⌘Z can bring these back.
      "store_collection_create",
      "store_collection_update",
      "store_collection_reorder",
      "store_collection_delete",
      "store_note_delete",
      // The operations journal, merges and metadata updates (see the host's hygiene.rs).
      "store_undo",
      "store_redo",
      "store_edit",
      "store_merge_sources",
      "store_merge_exact",
      "store_apply_metadata",
    ].includes(command)
  )
    emit("library-changed");
  // Tags turned into a property define (or undefine) it.
  if ((command === "store_tag_apply" && args?.operation?.property) || (command === "store_tag_restore" && args?.snapshot?.definition))
    emit("property-definitions-changed", { workspaceId: targetWorkspace, name: args?.operation?.property?.name ?? args?.snapshot?.definition?.[0] });
  // Several operations at once, or an undo that may take a definition back.
  if ((command === "store_tag_apply_many" && args?.operations?.some?.((o: any) => o?.property)) || command === "store_undo" || command === "store_redo")
    emit("property-definitions-changed", { workspaceId: targetWorkspace });
  // Every view showing a note or a PDF's highlights stays in step with edits made elsewhere.
  if (command === "store_note_save" || command === "store_note_meta" || command === "store_note_delete")
    emit("note-changed", { workspaceId: targetWorkspace, noteId: (result as any)?.id ?? args?.id, sourceId: (result as any)?.sourceId ?? args?.sourceId });
  // Backlinks are rewritten by these saves, and titles they show change with renames.
  if (["store_note_save", "store_note_delete", "store_canvas_save", "store_canvas_delete", "store_update", "store_edit", "store_delete", "store_undo", "store_redo", "store_merge_sources", "store_merge_exact", "library_apply_annotations", "library_save_annotations"].includes(command))
    emit("links-changed", { workspaceId: targetWorkspace, command });
  if (["library_apply_annotations", "library_save_annotations", "library_import_annotations"].includes(command))
    emit("annotations-changed", { workspaceId: targetWorkspace });
  };
}
