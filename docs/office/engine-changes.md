# Engine changes Key made

Each change to upstream crates (`crates/doc`, `layout`, `docx`, `engine`, `render`, …), newest first: what, why, and the test that covers it.

| Date | Crate | Change | Why | Test |
|---|---|---|---|---|
| 2026-11-28 | engine | `Session::recovery_id`: the record the active document keeps its recovery copy in | key-docx-host announces it (`doc.recovery`) so Key reopens a document's own copy after the host restarts | `recovery::desktop::tests::the_active_document_names_its_copy` |
| 2026-11-28 | doc, layout | `resolve::with_style_memo`: inside it, `StyleSheet::resolve_para_in`/`resolve_char_in` (outside a table style) walk a paragraph style's chain once per style and sheet; `wordcraft_layout::layout` runs in it | Layout resolved every paragraph's style chain several times a pass: on a 208-page document most of each keystroke's relayout | `resolve::tests::memoised_resolution_matches_and_follows_the_style_sheet` (and the layout suite) |
| 2026-11-28 | engine | `RecoveryInfo.path`: a recovery copy records the file its document was opened from or saved to (serde default, so older copies still read) | key-docx-host's `doc.openRecovered` reopens a copy with its file, so saving goes back there | `key-docx-host` `tests/host.rs::unsaved_edits_survive_a_crash_as_a_recovery_copy` |
| 2026-11-28 | engine | `cmd::insert::saved_copy` is `pub` (was `pub(crate)`) | key-docx-host's background `doc.autosave` writes the same copy `file.save` does (headers just made and empty left out) | `cmd::insert::tests::saved_copy_is_the_document_a_save_writes` |
| 2026-11-28 | engine | `speech::key_citation_spans` / `is_key_citation_link`: Read Aloud's Skip Citations and `caret.pastCitation` treat hyperlinks to `key://source/…` as citations, like Zotero/Mendeley/EndNote fields | Key's citations are links (as in Key's notes), not fields | `cmd::speech::tests::key_citation_links_count_as_citations` |
| 2026-11-28 | engine | `keymap::registry_keymap` is `pub` (was `pub(crate)`) | key-docx-host resolves `input.key` chords through the same keymap (registry shortcuts + Customize Keyboard overrides) as egui | `keymap::tests::legacy_saved_maps_import_as_overrides` |
