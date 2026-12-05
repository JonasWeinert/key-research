# Review v2: parity with v1 (main at 91c82082)

Every review action, command, UI entry point, setting, export and shortcut on main at
91c82082, and where it lives in v2 (`wave/review-v2`). The user's rule: nothing may be lost. This
branch may not merge until every row reads **v2** or **approved removal**.

Counts now: 148 v1 actions: **148 v2** (each with a typed `review.*` action and a test).

## How the v1 features run in v2

v1's engine features are kept, not rewritten: `plugins/org.key.review/crates/key-review/src/port/`
holds v1's modules (screening rules, pilots, assignment, agreement, duplicates, full texts,
library links, reporting, conduct checks, citation chasing, AI suggestions and their audit,
extraction pilots, contacts, exports, RevMan, bundles, migration from Covidence and Rayyan),
unchanged except for paths. They compute from `derive::State` as before, but there is no event
log any more:

- **Reading** (`port/store.rs`, `port/bridge.rs::project`): the state is projected from the
  review's spec (protocol and its versions, team, searches, pilots, assignments, saved
  strategies), its records database (metadata, screening cells and the audited cells' history,
  notes, labels, flags, removal, origin, duplicates, full texts, AI suggestions, and audited log
  columns for taken-back decisions, author contacts, library-link choices and operations,
  highlights and risk-of-bias study plans), the forms' extraction databases, the risk-of-bias
  databases, the GRADE database, and its **journal** (a K2 plugin-data record per review,
  collection `journal`, only for review-level facts with no row: see "What stays in the
  journal" below).
- **Writing** (`bridge.rs::apply`): new events are applied to the state, and the state's share
  is written back: records (`records.add` rows), the screening cells of the records they touch
  (person cells `tiab`, `ft`, `tiabNote`, `ftNote`, finals, reasons, stage), the spec, and the
  journal. v2's own actions and views see the same data (a decision made through
  `review.decideMany` is in v2's PRISMA, conflict view and cell history).
- **Actions**: `port/actions.json` names each ported action, the engine command it runs, its
  title and description; the manifest entries are generated from it (parameters in v2's names:
  `rowId`, `rowIds`, `person`, `phase` with `tiab`/`ft`) and `tests_v2` checks the two agree.
  The client methods are in `ui/review-v2.ts` (generated block "engine ports").
- **Tests**: v1's whole test suite runs over v2 storage (`port::tests*`, 104 tests), plus
  `port::tests_v2` (manifest, every action reaches the engine, a ported decision in v2's PRISMA
  and history). `KEY_REVIEW_REPROJECT=1` projects after every write to check the round trip.

## 1. Typed actions (`library.review.*` on main → `review.*` in v2)

| v1 (`library.review.*`) | v2 action | Tests |
|---|---|---|
| list | **v2** review.list (specs) and review.summaries (counts) | port::tests (screening, versions, merge, pilots, 20k records) |
| create | **v2** review.create | port::tests (screening, versions, merge, pilots, 20k records) |
| importReview | **v2** review.import | port::tests (screening, versions, merge, pilots, 20k records) |
| lookup | **v2** review.lookup | port::tests_records |
| linksForSource | **v2** review.links.forSource | port::tests_library_sync, port::host::commands::library_sync::tests |
| linkSuggestionsForSource | **v2** review.links.suggestionsForSource | port::tests_library_sync, port::host::commands::library_sync::tests |
| get | **v2** review.get (spec) and review.summary | port::tests (screening, versions, merge, pilots, 20k records) |
| stamp | **v2** review.stamp | port::tests (screening, versions, merge, pilots, 20k records) |
| rename | **v2** review.update {title} | port::tests (screening, versions, merge, pilots, 20k records) |
| archive | **v2** review.archive | port::tests (screening, versions, merge, pilots, 20k records) |
| delete | **v2** review.delete | port::tests (screening, versions, merge, pilots, 20k records) |
| teamSave | **v2** review.update {team} | port::tests (screening, versions, merge, pilots, 20k records) |
| protocolImpact | **v2** review.protocol.impact | port::tests (screening, versions, merge, pilots, 20k records) |
| protocolSave | **v2** review.protocol.save | port::tests (screening, versions, merge, pilots, 20k records) |
| templateRead | **v2** review.protocol.template | port::tests_records |
| formTemplates | **v2** review.forms.templates | port::tests_records |
| criteriaSuggestions | **v2** review.protocol.criteria | port::tests_records |
| previewFile | **v2** review.records.previewFile | port::tests_records |
| importFile | **v2** review.records.importFile | port::tests_records |
| importLibrary | **v2** review.records.addFromLibrary and review.records.importLibrary | port::tests_records |
| importInbox | **v2** review.records.importInbox | port::tests_records |
| dbRuns | **v2** review.search.runs | port::tests_records |
| importDbRun | **v2** review.search.import and review.search.importRun | port::tests_records |
| searchSave | **v2** review.search.save | port::tests_records |
| importRecords | **v2** review.records.add | port::tests_records |
| batchRemove | **v2** review.search.remove | port::tests_records |
| batchOrigin | **v2** review.search.origin | port::tests_records |
| recordOrigin | **v2** review.records.origin | port::tests_records |
| pairs | **v2** review.duplicates.pairs | port::tests_records |
| pairResolve | **v2** review.duplicates.resolve | port::tests_records |
| duplicates | **v2** review.duplicates | port::tests_records |
| records | **v2** review.records.list | port::tests (screening, versions, merge, pilots, 20k records) |
| queue | **v2** review.queue | port::tests (screening, versions, merge, pilots, 20k records) |
| record | **v2** review.record | port::tests (screening, versions, merge, pilots, 20k records) |
| recordsRemove | **v2** review.records.remove | port::tests_records |
| recordEdit | **v2** database.apply and review.records.edit | port::tests_records |
| studyLink | **v2** review.records.studyLink | port::tests_records |
| fillMissing | **v2** review.records.fillMissing | port::tests_records |
| enrich | **v2** review.records.enrich | port::tests_records |
| decide | **v2** review.decide and review.decideMany | port::tests (screening, versions, merge, pilots, 20k records) |
| undo | **v2** review.undo | port::tests (screening, versions, merge, pilots, 20k records) |
| retract | **v2** review.retract | port::tests (screening, versions, merge, pilots, 20k records) |
| resolve | **v2** review.resolve and review.resolveWith | port::tests (screening, versions, merge, pilots, 20k records) |
| reopen | **v2** review.reopen | port::tests (screening, versions, merge, pilots, 20k records) |
| note | **v2** review.records.note | port::tests_records |
| labels | **v2** review.records.labels | port::tests_records |
| flagsClear | **v2** review.records.flagsClear | port::tests_records |
| pilotCreate | **v2** review.pilot.create | port::tests (screening, versions, merge, pilots, 20k records) |
| pilotSet | **v2** review.pilot.set | port::tests (screening, versions, merge, pilots, 20k records) |
| assign | **v2** review.assign | port::tests (screening, versions, merge, pilots, 20k records) |
| agreement | **v2** review.agreement | port::tests (screening, versions, merge, pilots, 20k records) |
| prisma | **v2** review.prisma | port::tests (screening, versions, merge, pilots, 20k records) |
| audit | **v2** review.history (cell history) and review.audit (decision history) | port::tests (screening, versions, merge, pilots, 20k records) |
| fulltext | **v2** review.records.retrieval and review.fulltext.set | port::tests_records |
| fulltexts | **v2** review.fulltext.list | port::tests_records |
| fulltextMatch | **v2** review.fulltext.match | port::tests_records |
| fulltextCsvRead | **v2** review.fulltext.csv | port::tests_records |
| fulltextAttach | **v2** review.fulltext.attach | port::tests_records |
| fulltextDetach | **v2** review.fulltext.detach | port::tests_records |
| fulltextInfo | **v2** review.fulltext.info | port::tests_records |
| fulltextToLibrary | **v2** review.fulltext.toLibrary | port::tests_library_sync, port::host::commands::library_sync::tests |
| fulltextCheck | **v2** review.fulltext.check | port::tests_records |
| fulltextReconcile | **v2** review.fulltext.reconcile | port::tests_library_sync, port::host::commands::library_sync::tests |
| linkLibrary | **v2** review.links.link | port::tests_library_sync, port::host::commands::library_sync::tests |
| linksRefresh | **v2** review.links.refresh | port::tests_library_sync, port::host::commands::library_sync::tests |
| linkChanges | **v2** review.links.changes | port::tests_library_sync, port::host::commands::library_sync::tests |
| linkDiff | **v2** review.links.diff | port::tests_library_sync, port::host::commands::library_sync::tests |
| linkPending | **v2** review.links.pending | port::tests_library_sync, port::host::commands::library_sync::tests |
| linkTake | **v2** review.links.take | port::tests_library_sync, port::host::commands::library_sync::tests |
| linkSuggestions | **v2** review.links.suggestions | port::tests_library_sync, port::host::commands::library_sync::tests |
| linkConfirm | **v2** review.links.confirm | port::tests_library_sync, port::host::commands::library_sync::tests |
| linkReject | **v2** review.links.reject | port::tests_library_sync, port::host::commands::library_sync::tests |
| linkUnlink | **v2** review.links.unlink | port::tests_library_sync, port::host::commands::library_sync::tests |
| linkUndo | **v2** review.links.undo | port::tests_library_sync, port::host::commands::library_sync::tests |
| highlights | **v2** review.highlights | port::tests_library_sync, port::host::commands::library_sync::tests |
| highlightsApply | **v2** review.highlights.apply | port::tests_library_sync, port::host::commands::library_sync::tests |
| highlightsCarry | **v2** review.highlights.carry | port::tests_library_sync, port::host::commands::library_sync::tests |
| studies | **v2** Included view and review.studies | port::tests_records |
| extraction | **v2** extraction databases and review.extraction.record | port::tests_records |
| extract | **v2** database.apply and review.extraction.answer | port::tests_records |
| completeForm | **v2** review.extraction.complete | port::tests_records |
| formPreview | **v2** review.extraction.preview | port::selection::tests, port::logic::tests |
| selectionTargets | **v2** review.extraction.targets | port::selection::tests, port::logic::tests |
| parseSelection | **v2** review.extraction.parse | port::selection::tests, port::logic::tests |
| xpilotCreate | **v2** review.xpilot.create | port::tests_std_b |
| xpilotClose | **v2** review.xpilot.close | port::tests_std_b |
| xpilots | **v2** review.xpilots | port::tests_std_b |
| contacts | **v2** review.contacts | port::tests_std_b |
| contactSave | **v2** review.contacts.save | port::tests_std_b |
| outcomes | **v2** review.outcomes | port::tests_interop, port::migrate::tests |
| analyse | **v2** review.analysis.run and review.analyse | port::tests_interop, port::migrate::tests |
| analysisSave | **v2** review.analysis.save and review.analyses.save | port::tests_interop, port::migrate::tests |
| moderators | **v2** review.moderators | port::tests_interop, port::migrate::tests |
| synthesis | **v2** review.synthesis | port::tests_interop, port::migrate::tests |
| convert | **v2** review.convert | port::tests_interop, port::migrate::tests |
| conversionKinds | **v2** review.conversions | port::tests_interop, port::migrate::tests |
| exportR | **v2** review.analysis.export and review.exportR | port::tests_interop, port::migrate::tests |
| revmanExport | **v2** review.revman | port::tests_interop, port::migrate::tests |
| studiesExport | **v2** review.studies.export | port::tests_interop, port::migrate::tests |
| bundle | **v2** review.bundle | port::tests_interop, port::migrate::tests |
| migratePreview | **v2** review.migrate.preview | port::tests_interop, port::migrate::tests |
| migrate | **v2** review.migrate | port::tests_interop, port::migrate::tests |
| export | **v2** review.export | port::tests_interop, port::migrate::tests |
| robTools | **v2** review.rob.tools and review.rob.classicTools | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| robToolSave | **v2** review.rob.toolSave | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| robToolDelete | **v2** review.rob.toolDelete | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| robSetup | **v2** review.rob.setup and review.rob.classicSetup | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| robStudy | **v2** review.rob.study | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| robOverview | **v2** review.rob.assessments and review.rob.overview | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| robAssessment | **v2** review.rob.assessments | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| robAnswer | **v2** review.rob.answer and review.rob.classicAnswer | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| robEvidence | **v2** review.rob.evidence | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| robComplete | **v2** review.rob.complete | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| robFinal | **v2** review.rob.judge and review.rob.final | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| robMigrate | **v2** review.rob.migrate (no-op: nothing to migrate) | port::tests_v2 |
| robPlots | **v2** review.output.render {kind: rob} and review.rob.plots | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| robAnalyse | **v2** review.rob.analyse | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| gradeOverview | **v2** review.grade.list | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| gradeOutcome | **v2** review.grade.get | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| gradePreview | **v2** review.grade and review.grade.preview | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| gradeSet | **v2** review.grade.save | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| gradeDelete | **v2** review.grade.delete | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| gradeOrder | **v2** review.grade.order | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| gradeSof | **v2** review.grade.sof | port::tests_certainty; v2 rob::tests, analysis::grade::tests |
| chaseView | **v2** review.chase.view | port::tests_std_b |
| chaseStart | **v2** review.chase.start | port::tests_std_b |
| chaseStatus | **v2** review.chase.status | port::tests_std_b |
| chaseCancel | **v2** review.chase.cancel | port::tests_std_b |
| chaseImport | **v2** review.chase.import | port::tests_std_b |
| aiUse | **v2** review.ai.use | port::tests_std_b |
| aiAuditDraw | **v2** review.ai.auditDraw | port::tests_std_b |
| aiAuditClose | **v2** review.ai.auditClose | port::tests_std_b |
| conduct | **v2** review.conduct | port::tests_std_b |
| conductDismiss | **v2** review.conduct.dismiss | port::tests_std_b |
| conductRetractions | **v2** review.conduct.retractions | port::tests_std_b |
| checklist | **v2** review.checklist | port::tests_reporting |
| checklistNote | **v2** review.checklist.note | port::tests_reporting |
| protocolDoc | **v2** review.protocol.doc | port::tests_reporting |
| protocolRegister | **v2** review.protocol.register | port::tests_reporting |
| protocolUnregister | **v2** review.protocol.unregister | port::tests_reporting |
| searchReport | **v2** review.search.report | port::tests_reporting |
| searchSource | **v2** review.search.source | port::tests_reporting |
| searchPeerReview | **v2** review.search.peerReview | port::tests_reporting |
| searchPrior | **v2** review.search.prior | port::tests_reporting |
| reportExport | **v2** review.report.export | port::tests_reporting |
| aiSuggest | **v2** review.ai.suggest (main) | port::tests_std_b |
| aiExtract | **v2** review.ai.extract (main) | port::tests_std_b |
| fulltextBytes | **v2** review.fulltext.bytes (main) | tests/disable.test.tsx (main) |

### Added in v2 (no v1 action)
| Action | What | Tests |
|---|---|---|
| `review.duplicates.unfold` | a folded duplicate screened on its own again | port::tests_v2 |
| `review.fulltext.find`, `.findStatus`, `.findCancel` (main) | v1's bulk "Find full texts" (a UI loop over `web_find_pdf_for`) as a job: PDFs attached, pages to open listed | tests/review-main.test.ts |
| `review.outbox.put`, `.status` (main) | outputs handed to the browser extension through the bridge's outbox (pulled over the paired bridge, inserted with the document API's `block` op, acknowledged) | tests/review-main.test.ts, browser-bridge/bridge.test.ts (outbox), extensions/key-browser/test/outbox.test.mjs |
| `review.reader.follow` | v1's host command `review_reader_follow` as an action (main's caller fixed) | port::tests_library_sync |

### Host commands without actions
`review_ai_request`, `review_ai_answer`, `review_ai_extract_request`, `review_ai_extract_answer`
(main's steps around the AI service for `review.ai.suggest` and `review.ai.extract`),
`review_revman_check`, `review_fulltext_info`: **v2** (host commands of the plugin again).
`review_reader_follow`: **v2** as the typed action `review.reader.follow`; main's
`followSharedFiles` now runs it through the action catalogue (the breakage is fixed). The
library's ⌘Z hook `library_journal_step` is the plugin's again (link changes undo on both sides).

### Data moved out of the journal into databases
| What | Where now | Test |
|---|---|---|
| Extraction answers of v1 forms (`extract.value`, `.final`, `.complete`: values, quotes, pages, positions, AI calls) | an extraction database per form (`databases.forms`, also in `extraction`): a row per study bound to its source; final answers in typed cells (table fields as sub-rows); each reviewer's value (`<field>.by`, blind), the answer as given (`<field>.detail`, audited), the agreed answer (`<field>.final`, audited), `complete` (audited) and `done`. A typed cell edited in the database reads as that person's agreed answer | `port::tests::extraction_round_trips_through_its_databases` |
| v1-model risk of bias (`rob.*`: several assessors and blinding, custom tools, study plans, quotes, completion, consensus) | each tool's risk-of-bias database (`databases.rob`, key `classic:<id>` where a shipped package has the id): a row per study, a sub-row per result; agreed judgements in `<domain>.judgement` (consensus note in `.support`); each assessor's judgements, answers, quotes and completion in blind person cells; `assessor` and `final` audited. Study plans: the records database's `robPlan`. Saved tools and set-up: `extra.robTools`/`extra.robSetup`. Saved tools are listed by `review.rob.tools` with `reviewId` (`custom: true`), read by `review.rob.tool` with `reviewId`, and set up by `review.rob.setup`. A judgement set in the database (`review.rob.judge`) reads as that person's consensus | `port::tests_certainty::rob_round_trips_through_its_databases` |
| GRADE ratings and order | the review's GRADE database (`databases.grade`) | `port::tests_certainty::grade_round_trips_through_its_database` |
| Taken-back decisions, author contacts, library-link choices and operations, highlights, AI screening suggestions with their call (`decision.retract`, `contact.log`, `link.*`, `highlight.set`, `ai.suggest`) | the records database's audited columns `retractions`, `contacts`, `libraryLink`, `highlights`, `aiLog` | the full port suite with `KEY_REVIEW_REPROJECT=1` (`tests_library_sync`, `tests_std_b`, `tests`) |

### What stays in the journal
Review-level facts with no row, so no column: citation-searching rounds (`chase.round`), the
AI-use log and audits (`ai.prompt`, `ai.audit`), conduct dismissals and retraction checks
(`conduct.dismiss`, `conduct.retractions`), extraction pilot rounds and piloted forms
(`xpilot.set`, `form.piloted`), protocol registration (`protocol.register`), checklist notes
(`checklist.note`) and PRISMA-S details (`search.source`, `search.peer_review`, `search.prior`).
Each concerns the review as a whole (or several records and forms at once), so no database row
holds it. As a fallback the journal also keeps events no database can hold: an answer to a form
or tool the review never had, and kinds from a newer Key.

## 2. UI entry points

| v1 (91c82082) | v2 |
|---|---|
| View `review` (ReviewPage and its tabs) | **v2** `ui/v2/ReviewTab.tsx`: Overview, Searches, Records, Title & abstract, Full text, Extraction, Risk of bias, Analysis, Certainty; v1 Setup → Protocol and Review settings sheets; v1 Sources → Searches, Records and the Import sheet |
| Sidebar section "Reviews" | **v2** (entry.tsx ReviewsRow) |
| Hosts `review-sheets` (new review, send to review) | **v2** |
| Palette "New systematic review…", "Open review file…" | **v2** (Open uses `review.import`) |
| Selection action "Send to review…" (library, Inbox) | **v2** (Inbox works come in as records through `review.records.importInbox`, under other methods; `port::tests_v2::inbox_works_are_sent_to_a_review`) |
| Seams `org.key.review.source`, `org.key.review.send` | **v2** (ReviewLinks over `review.links.forSource`; SendRunToReview over `review.search.import`) |
| Review actions menu | **v2** (rename, protocol, settings, import, Covidence/Rayyan preview, exports via `review.export` kinds, studies RIS/BibTeX/CSV, RevMan, bundle, PRISMA checklist sheet, archive, delete with "also delete its databases") |
| Conflict resolution, record history, note, outputs/insert sheets | **v2** |
| Full-text tools: reader beside, attach, find, retrieval status | **v2**; marks in the reader, in-pane browser, link sync, not-retrieved sheet **v2** in Title & abstract / Full text › Reader, the classic panel (`ui/v2/classic.tsx`, cf0e4add) |
| RoB assess (official wording apart from Key's label, suggestion, override with reason, support, keys), plots, report | **v2**; tool editor and assessor blinding **v2** in Risk of bias › Assessors and tools, the classic panel (`ui/v2/classic.tsx`, cf0e4add). ROBINS-I V2 and ROBINS-I suggest domain judgements (0cfa9dd8); JBI checklists ship labels only (62b99ace) |
| Forest, funnel, leave-one-out, subgroups, HK, R/Python with install confirmation and log, open folder | **v2**; advanced synthesis figures (bubble, contour funnel, influence, Baujat, cumulative) and conversions **v2** in Analysis › Synthesis tools, the classic panel (`ui/v2/classic.tsx`, cf0e4add) (engine: `review.synthesis`, `review.convert`) |
| GRADE ratings and SoF | **v2** (`review.grade`, `review.grade.save/list`) |
| Forms editor | **v2** as database columns and starter forms; pick-from-text, AI extract, extraction pilots, contacts **v2** in Extraction › Reader and tools, the classic panel (`ui/v2/classic.tsx`, cf0e4add) (engine: `review.extraction.targets/parse`, `review.ai.extract` (main), `review.xpilot.*`, `review.contacts*`) |
| AI screening suggestion, cheat sheet | cheat sheet **v2**; AI suggestion **v2** in the screening Reader, the classic panel (`ui/v2/classic.tsx`, cf0e4add), over main's typed `review.ai.suggest` |
| Not yet wired in the UI although the actions exist (before cf0e4add; now each is in a stage's classic panel) | duplicate pairs queue, `chase.*`, `ai.*`, pilots, contacts, conversions, synthesis and moderators, conduct, `links.*` sync, highlights, `protocol.doc/register`, `search.report/peerReview/prior`, `fulltext.match/csv/reconcile/toLibrary` |
| Help texts `help-review.ts`, `help-review-synthesis.ts` | **v2**: the package's Help topics (`ui/help.ts`, c8730a24), reworded for v2's tabs (Protocol, Searches and Records, Extraction › Forms) |

## 3. Keyboard shortcuts
Screening: I/E/M (configurable), 1–9 reasons, 0 last reason, Esc, J/→/↓, K/←/↑, U and ⌘Z
(`review.undo`), N note, H history, R resolve, ? keys: **v2**. RoB: J/K, 1–9 answers, ↩ take
the suggestion, ⌘↩ and ⌥↓/⌥↑ next and previous study: **v2**. Label keys, reader
0/Backspace/Esc, ⌥S: **v2** in the classic panel (`ui/v2/classic.tsx`, cf0e4add).

## 4. Per-review settings
| v1 | v2 |
|---|---|
| Reviewers per record per stage, blind, any reviewer resolves, maybe per stage, auto-advance, decision keys | **v2** (protocol and `protocol.settings`; the protocol keeps every key it is given) |
| Rule suggestions, AI assistance, mirror marks as highlights, keep linked records in step | **v2** in the protocol (`rules`); their UI **v2** in Overview › Setup, the classic panel (`ui/v2/classic.tsx`, cf0e4add) |
| RoB: tool, assessors, blinding | **v2** (Risk of bias › Assessors and tools; stored in `extra.robSetup`) |

## 5. Imports and exports
| v1 | v2 |
|---|---|
| Records .ris .bib .bibtex .nbib .txt .xml .csv .tsv .json .medline | **v2** `review.records.importFile {text or path}` (host's `bibtex.records`), `review.records.previewFile` |
| Review file .json (export and open), Covidence/Rayyan CSV migration, RoB tool JSON, full-text CSV | **v2** `review.export {kind: review}`, `review.import`, `review.migrate.preview`, `review.migrate`, `review.rob.toolSave`, `review.fulltext.csv` |
| Exports review, screening, audit, template, prisma-checklist, methods-draft, protocol, search-report, prisma, extraction, extraction-long, dictionary, outcomes, outcome-table, sof-html/md/csv, grade-csv; studies RIS/BibTeX/CSV; R project, RevMan, bundle | **v2** `review.export`, `review.report.export`, `review.studies.export`, `review.exportR`, `review.revman`, `review.bundle`; plus v2's own PRISMA (SVG, PNG, TikZ, LaTeX), SoF and study tables, R and Python projects |
| Figures SVG and PNG | **v2** |

## 6. Elsewhere in the app
| v1 | v2 |
|---|---|
| `renderer/source-full-texts.tsx` review links, `plugins/org.key.literature/ui/db-results.tsx` Send to review | **v2** (providers are the v2 seams) |
| main `index.ts` review section, `review-reveal`, review browser, `review_reader_follow` | **v2** for the reader follow (`review.reader.follow`); review browser pane **v2** (`ui/review-browser.tsx` in the full-text reader, the classic panel (`ui/v2/classic.tsx`, cf0e4add)) |
| preload `review-changed`, `review-reveal` channels | kept |
| `action-specimen-model.ts`, `shell-review-specimen.json`, `shell-specimen.tsx` review specimens | **v2**: `shell-review` / `shell-review-screening` on review v2's fixture (ed818c7f) |
| `scripts/smoke-review*.cjs` (8) | **v2** (d409ceb0, 20d3bc99, 4a1928db, 3f7cb97e, 5b7317fc) |
| `docs/review-design.md`, `docs/review-sync.md` | superseded by review-v2.md and this map |

## 7. Known limits (closed on this branch)
| Limit | Now | Tests |
|---|---|---|
| A single row opened showed every blind entry | `database.row` takes `viewer`; blind person cells are masked as in windows (others counted; revealed to leads and arbiters); without a viewer every blind entry is hidden | `tests/host.rs` (row read as ann, lead, nobody) |
| Formula columns could not feed analyses (rows were read unresolved and formula windows refused) | the review reads its databases through formula windows, so a formula column (a log odds ratio from four cells …) maps to an analysis role like any number | `extraction::formula_tests` |
| The shared database page opened a single row without a viewer, so on a review's database every blind entry was hidden, the reviewer's own included | `database.row` from the database page passes the person the window acts as in the review the database belongs to (seam `org.key.review.viewer`); other databases are read as before | `plugins/org.key.review/tests/viewer-seam.test.ts` |
| Read back from storage, a reviewer's second decision with the same value (a new reason, Other text or note) was lost, and the AI-use log lost each suggestion's model and prompt | the decision's detail history projects it; the AI suggestions are kept whole in `aiLog` | the port suite with `KEY_REVIEW_REPROJECT=1` (perf tests aside): `the_criterion_asked_when_excluding_or_maybe_with_other`, `old_reviews_merge_reasons_into_criteria`, `ai_suggestions_are_logged_compared_audited_blind_and_disclosed` |
| R and Python runs were not on the scheduler ledger | each analysis job holds a background slot from start to finish through the host's `scheduler.jobs` seam (`scheduler_host::begin_job/finish_job`: the kernel's permits under Key, the local ledger on its own), booked to org.key.review | `analysis::runtime::ledger_tests`, `scheduler_host::tests::a_job_holds_a_slot_until_it_finishes` |

## 8. Still to do on the engine side (this branch)
Nothing. CASP's 11 checklists ship as risk-of-bias packages built verbatim from CASP's official
Word forms (`plugins/org.key.review/scripts/casp-packages.mjs`, sources and hashes in
`rob-tools/wording/VERSIONS.md` and `casp-sources.json`, CC BY-NC-SA 4.0 with CASP's attribution
and citation): `rob::tests::casp_checklists_ship_their_wording_with_licence_and_citation`,
`plugins/org.key.review/tests/casp-packages.test.ts`.
