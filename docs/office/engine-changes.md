# Engine changes Key made

Each change to upstream crates (`crates/doc`, `layout`, `docx`, `engine`, `render`, …), newest first: what, why, and the test that covers it.

| Date | Crate | Change | Why | Test |
|---|---|---|---|---|
| 2026-11-28 | doc, layout | `resolve::with_style_memo`: inside it, `StyleSheet::resolve_para_in`/`resolve_char_in` (outside a table style) walk a paragraph style's chain once per style and sheet; `wordcraft_layout::layout` runs in it | Layout resolved every paragraph's style chain several times a pass: on a 208-page document most of each keystroke's relayout | `resolve::tests::memoised_resolution_matches_and_follows_the_style_sheet` (and the layout suite) |
| 2026-11-28 | engine | `speech::key_citation_spans` / `is_key_citation_link`: Read Aloud's Skip Citations and `caret.pastCitation` treat hyperlinks to `key://source/…` as citations, like Zotero/Mendeley/EndNote fields | Key's citations are links (as in Key's notes), not fields | `cmd::speech::tests::key_citation_links_count_as_citations` |
| 2026-11-28 | engine | `keymap::registry_keymap` is `pub` (was `pub(crate)`) | key-docx-host resolves `input.key` chords through the same keymap (registry shortcuts + Customize Keyboard overrides) as egui | `keymap::tests::legacy_saved_maps_import_as_overrides` |
