# Proofing in the office editors

The DOCX and PPTX editors check spelling and grammar with the same checker, dictionaries and lists.
They also offer the same commands, labels and keys. This page lists what differed (audit of
2026-11-29), what is shared now and where, and what still differs.

In Key the checker is Key's app-wide choice, and the dictionary, Ignore All, AutoCorrect and the
options are shared with notes and text fields: [docs/spelling.md](../spelling.md). Key Settings ›
Spelling & AutoCorrect takes the place of the editors' Custom Dictionary, AutoCorrect Options and
File › Options › Proofing / Language (`HostIntegration.proofing`). The rest of this page holds as
it is.

## Where it lives

| Part | Shared | DOCX | PPTX |
|---|---|---|---|
| Checker | `plugins/org.key.office/crates/key-office/kit/src/proof.rs`: Key's engine (`proof::Engine`): the browser's (`proof/browser.rs`, answers from Key's app), macOS's for every language (`proof/system.rs`), or, with no choice made, craft-proof with macOS for the languages it has no dictionary for | WordCraft's layout through its provider seam (`docx/src/spell.rs`); WordCraft draws the squiggles | The kit's `Proofer` worker (`pptx/src/spell.rs`); the UI draws the squiggles from `patch.proofing` |
| Language list | `proof::LANGUAGES`, `proof.languages` | answered by `Core::dispatch` | answered by `spell::dispatch` |
| User dictionary | `proof::learn` / `forget` / `set_user_dictionary_file`, `proof.dictionary`, file `KEY_OFFICE_USER_DICTIONARY` (Key: `userData/custom-dictionary.txt`) | each session's `user_dict_path` is the same file (`spell::prepare`) | `proof.learn`; DeckCraft's own `review.addToDictionary` is redirected to it |
| Ignore All | `proof::ignore` plus `proof::on_ignore` hooks | `review.ignoreAll` also reaches the kit's list; the kit's reaches WordCraft's (`spell::install`, `spell::host_command`) | `proof.ignore` |
| Marks after another editor's change | — | idle tick: `spell::refresh_dictionary` lays out again and sends a `doc.patch` | `proof_tick` (generation) |
| Context menu rows | `office-kit/src/proofing/menu.ts` `proofMenuItems` | `docx-ui/src/ribbon/Overlays.tsx` (`docxProofActions`) | `pptx-ui/src/proofing/menu.ts` (`markActions`) |
| Language menu | `languageMenuItems` | Review › Language (plus Language Preferences…) | Review › Language |
| Language dialog | `office-kit/src/dialogs/shared/language.tsx` (lists the host's languages) | `docxLanguage` binding | `pptxLanguage` binding |
| Spelling & Grammar pane | `office-kit/src/proofing/pane.tsx` (`registerSpellingPane`, `SpellingSource`, F7 / ⇧F7 `attachProofingKeys`) | `docx-ui/src/proofing` (`docxSpelling`: WordCraft's `review.spelling` walk) | `pptx-ui/src/dialogs/format/spelling-source.ts` (`deckSpelling`: `proof.list` walk) |
| Custom Dictionary | Key Settings › Spelling & AutoCorrect (`office-kit/src/proofing/dictionary.tsx` without a host) | Language menu | Language menu, `review.dictionary` |
| Status bar | `office-kit/src/proofing/status.tsx` (`ProofingStatus`, `LanguageStatus`) | issues in the document | issues on the slide |

## Differences found, and what both do now

| Area | DOCX before | PPTX before | Both now |
|---|---|---|---|
| Languages offered | 38 tags in `review.tsx` | 32 tags (`DECK_LANGUAGES`); missing en-IN, en-IE, en-NZ, en-ZA, es-419, es-UY, et-EE, zh-TW, id-ID; had fr-CA, de-CH, be-BY which DOCX lacked | One list of 41 tags from the host (`proof.languages`). Each says how it is spelled (Key's dictionary, macOS spelling, not checked), and the dialog shows that |
| Language menu | 9 quick languages, Do Not Check Spelling or Grammar, Set Proofing Language…, Language Preferences… | Set Proofing Language…, Set for All Text… | The same 9 quick languages, Do Not Check Spelling or Grammar, Set Proofing Language…, Set for All Text…, Custom Dictionary… (DOCX keeps Language Preferences…) |
| Language dialog scope | check box "Apply to the whole document" | radio buttons "Apply to: Selected text / Whole presentation" | radio buttons in both (Whole document / Whole presentation) |
| Detect language automatically | check box saved a preference that nothing read | none | removed from DOCX: neither editor detects (see gaps) |
| Set As Default | yes (document default and future documents) | none | unchanged (see gaps) |
| Run language in the file | `w:rPr/w:lang w:val`, `w:noProof` | `a:rPr lang`, `noProof="1"` | unchanged; round-trip tests in both back-ends (`docx/tests/proofing.rs`, `pptx/tests/host.rs`) |
| Language of unmarked text | the document's defaults (`w:docDefaults`), else en-US | the deck's first run with a language, else en-US | unchanged (each format's own rule) |
| Suggestions | craft-proof / macOS through WordCraft's provider | `proof::suggest` (the same two) | same checker; context menus list at most 6 |
| Context menu | heading, corrections, Ignore All, Add to Dictionary | the same plus "Checking…" while corrections come and "Spelling…" | one builder: heading, corrections or "Checking…" / "(no suggestions)", Ignore All, Add to Dictionary, Spelling & Grammar… |
| Ignore All | WordCraft's list and craft-proof's | the kit's list and craft-proof's | one list: a word ignored in either is ignored in both, including languages macOS spells (German, Italian, Czech…) |
| Add to Dictionary | craft-proof in memory; Key never gave a file, so words were lost on quit | craft-proof in memory; DeckCraft's own command (command search) wrote DeckCraft's own file, which the checker doesn't read | Key's one file, read at start and written on every add/remove from either editor; open documents re-mark at once |
| Custom dictionary | File › Options › Proofing (the backstage Key hides) | "Dictionary" dialog about DeckCraft's Hunspell folders, not the checker in use | Custom Dictionary… in both (list, add, remove; shows the file) |
| Spelling pane | right pane "Editor": walk, Ignore Once / Ignore All / Add to Dictionary, a suggestion changes, Change…, Add to AutoCorrect, Read Aloud; no Change All | modal "Spelling" sheet: Ignore / Ignore All / Add / Change / Change All, issues left | one right pane "Spelling & Grammar": the flagged word in context, suggestions, Change to, Ignore Once, Ignore All, Add to Dictionary, Change, Change All, Add to AutoCorrect, issues left (PPTX), Read Aloud (DOCX), stale-selection notice (DOCX) |
| F7 | WordCraft's keymap selected the next issue without opening the pane | opened the Spelling sheet | opens the pane and starts a check in both; ⇧F7 opens the Thesaurus in both |
| Check Spelling as You Type | File › Options › Proofing only | Review › Proofing check box | Review › Proofing check box in both (`review.proofing` / `proof.check`), per document |
| Review › Proofing | Spelling & Grammar (keytip C), Thesaurus, Word Count | Spelling (S), Thesaurus, Dictionary | Spelling & Grammar (SP), Thesaurus, Check Spelling as You Type; DOCX keeps Word Count |
| Status bar | own 9-name table; tip "N proofing issues: check spelling and grammar"; language opens the dialog | own 9-name table; tips about the slide; language ran `format.language` | shared items: language names from `Intl.DisplayNames`, the same tips ("… in this document" / "… on this slide"), proofing opens the pane, language opens the dialog |
| AutoCorrect | full dialog (`tools.autocorrect`), Add to AutoCorrect | engine list (`text.autocorrect`), no UI | Add to AutoCorrect in the pane in both |
| Grammar | craft-proof grammar; "Mark grammar errors as you type" option | craft-proof grammar, always on | same rules; the option stays DOCX-only |
| What is checked | the text WordCraft lays out, as it marks it | slide shapes, groups, table cells and speaker notes | unchanged |
| Speaker notes | — | marks in the notes pane, the same context menu | unchanged |
| Hyphenation | Layout › Hyphenation (craft-proof patterns) | none | unchanged (see gaps) |

## Still different (gaps)

- **Detection.** Neither editor detects a paragraph's language; text is checked in the language its
  runs are marked with. DOCX's "Detect language automatically" stored a preference nothing read and
  is gone from the dialog.
- **Set As Default** exists only in DOCX. DeckCraft has no default language for new text apart from
  Set for All Text….
- **AutoCorrect Options.** In Key: one list (Settings), given to both engines; the engines' other
  rules (two initial capitals, days, ordinals…) keep their own defaults. Without a host only DOCX
  has the dialog.
- **Thesaurus.** DOCX has a pane, PPTX a dialog.
- **Mark grammar errors as you type** and the "ignore words in UPPERCASE / with numbers / internet
  addresses" options are DOCX's (File › Options). PPTX always uses craft-proof's defaults (all three
  on).
- **Check Spelling as You Type** is app-wide in Key (Settings); each document can still turn it
  off for itself (Review › Proofing).
- **The DOCX pane walks the caret's story.** Text in headers, footnotes or text boxes is checked
  when the caret is in them. The PPTX pane walks the whole deck, notes included.
- **macOS grammar** isn't used. With the system engine grammar is craft-proof's rules: WordCraft
  has no seam for another grammar checker. `macspell` asks `NSSpellChecker` for spelling and text
  replacements.
- **Hyphenation** is DOCX-only.
- **Key's notes** use Chromium's spell checker (macOS's `NSSpellChecker` underneath). They now
  have a spelling context menu and read Key's dictionary: its words are given to Chromium, which
  teaches macOS (docs/spelling.md).
- Pack languages come back from craft-proof with lower-case regions (`fr-fr`) in PPTX marks and the
  pane's badge; names are shown through `Intl.DisplayNames`, which doesn't mind.
