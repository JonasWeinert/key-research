//! Key's office host, the PPTX back-end: DeckCraft sessions (vendor/key-pptx) behind the kit's
//! router, to the DOCX back-end's standard (docs/office/host-protocol.md, "PPTX"): documents
//! (new, open, save, export, autosave, recovery), commands and their states from DeckCraft's
//! registry, keys, typing, the input method, the clipboard and the pointer through the engine's
//! own paths, patches with the selection's geometry, slides as first-class (stable ids and link
//! keys, sections, masters and layouts), tiles and thumbnails cached by slide id on the shared
//! renderer, extraction for Key's index and Key citations on slides.
//!
//! The UI's types are `plugins/org.key.office/ui/pptx-ui/src/engine/protocol.ts`.
//!
//! Conventions:
//! - **Surfaces** are the pages: slides in Normal view; in Slide Master view each master followed
//!   by its layouts; the handout or notes master in theirs (`patch.view.surfaces`). A press on
//!   another surface makes it the edited one. Tiles cover `pages[i].extent` (the slide grown onto
//!   the pasteboard), cached by the surface's stable key (a slide's engine id) and the revision
//!   its picture last changed at ([`render`]); `changedPages` never lists slides that only moved.
//! - **Slide keys** (`slide:<key>` anchors, [`slides`]): the slide's `KEY_SLIDE` tag, else its
//!   file's `p:sldId`, else `s<engine id>`, given on open (not an edit) and to copies; `--extract`
//!   gives the same. `doc.slideOf` resolves an anchor (or an old link's `number`).
//! - **Autosave** as DOCX (`doc.autosave` on a writer thread, `CHANGED_ON_DISK:`…, `doc.markSaved`
//!   clean when the deck is the one written); `.pptx`, `.potx`, `.ppsx`, `.deckcraft` only.
//! - **Recovery** copies are DeckCraft's AutoRecover records in `<KEY_DOCX_RECOVERY_DIR>/pptx`
//!   (apart from DOCX's), at most every 10 s on a worker; `doc.recoverable`, `doc.openRecovered`,
//!   `doc.discardRecovered` take `format: "pptx"` to reach this back-end; `doc.recovery` events.
//! - **Commands** are DeckCraft's registry (`commands.list`) minus those that open, close or switch
//!   the session's presentation (Key does that), plus the host's (`states::HOST_COMMANDS`).
//!   `cmd.runSteps` and the host's own edits are one undo step ([`doc::as_one_step`]).
//! - **Pointer**: DeckCraft's tools through `Session::pointer` (select, multi-select, marquee,
//!   move, resize, rotate, adjust, line ends, text caret and drag selection in shapes and cells,
//!   table borders, drawing); double and triple clicks act at the release as in egui; crop mode
//!   is the host's ([`crop`]). Hovers report links and Key citations; a click on a citation asks
//!   for its card (`{kind: "citation", href}`), ⌘-click on a web link `{kind: "openUrl"}`.
//! - **Notes** ([`notes`]): a second text story laid out at the notes pane's width
//!   (`notes.view`), drawn by `notes.render`; the pointer (`story: "notes"`), keys, typing, the
//!   input method and formatting edit them, with their geometry in `selection.notes`.
//! - **Spelling** ([`spell`]): marks as you type on the slide and in the notes from the kit's
//!   proofing worker (`patch.proofing`, never waiting; `doc.patch` events as checks finish), and
//!   `proof.suggest/replace/ignore/learn/list/check`.
//! - **Presenting** ([`show`]): `show.start/next/prev/goto/stepDone/status/frame/end` on
//!   DeckCraft's show state machine; frames drawn as the show draws them (no prompts or editing
//!   chrome), animations at a time into the step, transitions composited.
//! - **Citations** ([`cite`]): run links to `key://source/…`, works per shape in `KEY_CITATIONS`,
//!   Key's data in the deck tag `KEY_CITATION_DATA`, the bibliography a text box `KEY_BIBLIOGRAPHY`.
#![deny(clippy::unwrap_used, clippy::expect_used)]

pub mod cite;
pub mod comments;
pub mod crop;
pub mod doc;
pub mod extract;
pub mod geometry;
pub mod host;
pub mod input;
pub mod modes;
pub mod notes;
pub mod protocol;
pub mod render;
pub mod save;
pub mod show;
pub mod slides;
pub mod spell;
pub mod states;
pub mod vim;

pub use extract::{extract, slide_text};
pub use host::{Core, EXTENSIONS, KIND, start};
