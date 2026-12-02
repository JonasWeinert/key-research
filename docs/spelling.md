# Spelling & AutoCorrect in Key

Key has one spelling and AutoCorrect setup for every place you type: notes, text fields, canvas
text, Word documents and PowerPoint decks. There is one engine choice, one user dictionary, one
Ignore All list, one AutoCorrect list and one Settings section (Key Settings › Spelling &
AutoCorrect). The office editors' Proofing options, AutoCorrect Options, Custom Dictionary and
Language Preferences open that section.

## Facts about the two checkers on macOS (checked 2026-11-29)

Checked with Electron 43.3.0 (Chromium 150) on macOS 26 (Darwin 25.5) by scratch probes that
called the APIs below directly and asked `NSSpellChecker` from Swift.

| Question | Answer |
|---|---|
| What is Chromium's checker on macOS? | `NSSpellChecker`, in its automatic-language mode (`automaticallyIdentifiesLanguages` true). A word counts as right if any language in System Settings › Keyboard › Text Input accepts it. With 34 languages on the test Mac, `sentense` and `teh` passed as single words (some language accepts them), while `recieve` and `Fehlr` were marked. |
| `session.setSpellCheckerLanguages(["de-DE"])` | Does nothing on macOS. `getSpellCheckerLanguages()` stayed `["en-GB"]` (the Mac's language). `availableSpellCheckerLanguages` lists 57 tags anyway. |
| `webFrame.isWordMisspelled` / `getWordSuggestions` | Work on macOS. They return false until the checker has started, a moment after the page loads. Once warm, a word costs about 0.5 ms. A misspelled word's suggestions cost about 10 ms. A string of words is "misspelled" when any word in it is. Asking about 32 joined words at a time, and halving on a hit, was slower than asking a word at a time: 1.2 s against 0.85 s for 1,819 words. |
| Context menu | `params.misspelledWord` and `dictionarySuggestions` are filled over a word Chromium marked in editable text. |
| `session.addWordToSpellCheckerDictionary(w)` | Writes Chromium's `Custom Dictionary.txt` in the profile **and** calls `NSSpellChecker learnWord`. While Key runs, `hasLearnedWord(w)` is true and every app on the Mac accepts the word. `removeWordFromSpellCheckerDictionary` unlearns it. `~/Library/Spelling/LocalDictionary` wasn't rewritten within seconds. |
| `session.setSpellCheckerEnabled(false)` | Turns checking off. `isWordMisspelled` then answers false. |
| `NSSpellChecker` with an explicit language | Strict per language. `sentense` and `teh` are wrong in `en`. `colour` is right in `en_GB` and wrong in `en`. |
| macOS grammar | `checkGrammarOfString` works (it flags "He go"). |
| macOS text replacements | `userReplacementsDictionary` returns them (`omw` → "On my way!"). |

So on a Mac, "the browser's checker" and "the system's checker" are **the same spell checker**
(`NSSpellChecker`). What differs is how it is asked:

| | Browser (default) | System |
|---|---|---|
| Who checks | Chromium: notes and fields as you type; documents and decks through `webFrame` in a hidden page | Notes and fields: still Chromium (Chromium can't do otherwise). Documents and decks: key-office-host asks `NSSpellChecker` itself (`key-office-macspell`) |
| Language | Automatic. Any language on the Mac counts, and Key's language setting and a run's `w:lang` can't change it | The text's own language (`w:lang`, `a:rPr lang`, Review › Language). Strict per language; craft-proof's dictionaries cover languages macOS lacks |
| Grammar | None. Chromium has no grammar | Key's grammar rules (craft-proof), "Mark grammar as you type". macOS's own grammar isn't used (see gaps) |
| Dictionaries Key ships | Not used | craft-proof's (embedded English, Language packs) only where macOS has no dictionary for the language |
| Where Add to Dictionary goes | Key's file **and** Chromium's dictionary, which teaches macOS (every app accepts the word) | The same. Notes are spelled by Chromium in both modes, so Key's words must reach it |
| Suggestions in the office editors | Chromium's (`getWordSuggestions`) | macOS's for the run's language |

On other platforms (not shipped) Chromium uses Hunspell, and `setSpellCheckerLanguages` and
`webFrame` follow Key's languages. The browser path is written for that, but it is only tested
on macOS.

## How it fits together

- **The setting.** `AppSettings.spelling` in `app-settings.json` holds the engine
  (`browser` | `system`), checkAsYouType, grammar and autocorrect (replaceText,
  capitalizeSentences, systemReplacements, entries). The shape, defaults and rules are in
  `src/shared/spelling.ts`.
- **The service.** `src/main/spelling.ts` (`SpellingService`) is reached over IPC
  (`key:spelling`) and announces changes as `spelling-changed`. It:
  - turns Chromium's checking on or off for Key's session;
  - gives key-office-host the engine (`KEY_OFFICE_SPELLING`, `KEY_OFFICE_GRAMMAR`,
    `KEY_OFFICE_CHECK_SPELLING` at start, `proof.configure` later);
  - answers the host's wanted words with Chromium's checker;
  - keeps Key's dictionary and Chromium's in step;
  - keeps the session's Ignore All list;
  - puts Key's AutoCorrect list into every open document's engine;
  - shows the spelling context menu over editable text in Key's windows.
- **The office host** (`plugins/org.key.office/crates/key-office/kit/src/proof.rs`, `proof/browser.rs`) gets these
  commands, answered at once on the router's reader thread:
  - `proof.configure {engine, grammar, checkAsYouType}`;
  - `proof.wanted {max}` gives back the words it wants, in the order they were first asked about.
    Layout asks in document order and a deck about the slide on screen, so what you see is
    answered first. A `proof.wanted` event says there are some.
  - `proof.verdicts {words: [{word, misspelled, suggestions}]}`. The answers are kept per word.
    The paragraphs that waited are proofed again through the existing incremental path
    (WordCraft's `refresh_proofing`; the deck worker's "answered" counter). Typing never waits.

  Other commands: `proof.ignoreAll {word}` and `proof.ignored`, `proof.replacements` (macOS's
  text replacements), and the events `proof.dictionaryChanged` and `proof.ignored`. With either
  engine, the DOCX back-end's WordCraft provider spells every language in place of craft-proof
  (`SpellingProvider::replaces`, a seam in the key-docx fork). The deck back-end's checker is the
  kit's own.
- **AutoCorrect** has one list, applied when a word ends (space or punctuation):
  - notes: `plugins/org.key.notes/ui/note-editor/autocorrect.ts`, one transaction, so ⌘Z undoes it;
  - Key's text fields and editable text: `renderer/spelling/autocorrect-dom.ts`, not in
    password, search or opt-out fields;
  - documents and decks: their engines' own AutoCorrect, made Key's list on open and on every
    change (`cmd.runSteps` of `tools.autocorrect` or `text.autocorrect`).

  "Use macOS's text replacements" adds `userReplacementsDictionary`, and Key's entries win.
  The engines keep their other Word/PowerPoint rules (TWo INitial CApitals, days, ordinals…).
- **Office UI.** `HostIntegration.proofing` (office-kit) sends the Custom Dictionary and
  AutoCorrect Options dialogs, DOCX's File › Options › Proofing / Language panes and Language
  Preferences… to Key Settings. Add to AutoCorrect in the Spelling & Grammar pane adds to Key's
  list. The editors' own dialogs remain for the browser harness, which has no Key.

## Speed

Two long documents, the second a working paper with Zotero citations, timed on the release
host:

| Document | Open | Words wanted | Chromium check | Suggestions (misspelled words) |
|---|---|---|---|---|
| Protocol with references | 0.29 s | 1,819 | 0.85 s | 1.0 s (85 words) |
| Working paper | 0.18 s | 1,667 | 0.70 s | 0.5 s (41 words) |

All of this runs in the background, 400 words a round trip. Typing in the open document took 1 to
2 ms a key while no word had been answered yet. Marks appear progressively, in document order.

## Test runs

In a test run (`KEY_TEST_MODE`) words are never given to Chromium: they would teach the Mac's
spell checker. They are noted in `__keyTest.spellingWords` for `smoke-spelling` to check.
