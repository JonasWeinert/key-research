# Review v2: parity with v1 (main at 91c82082)

Every review action, command, UI entry point, setting, export and shortcut on main at
91c82082, and where it lives in v2 (`wave/review-v2`). The user's rule: nothing may be lost. This
branch may not merge until every row reads **v2** or **approved removal**.

Key: **v2** works in v2 (where). **partial** some of it works (what is missing). **port** not in v2
yet: to be rebuilt on the databases and typed actions (the v1 code is in git at 91c82082:
`plugins/org.key.review/crates/key-review/src/<module>.rs`, `ui/<file>`).

Counts at the end of this branch: 148 v1 actions: 27 v2, 24 partial, 97 port. UI: every v1
surface is port (the v2 UI pass has not started on this branch).

## 1. Typed actions (`library.review.*` on main → `review.*` in v2)

### Reviews, protocol, team (17)
| v1 | v2 |
|---|---|
| list, get, delete | **v2** `review.list`, `review.get`, `review.delete` |
| create | **partial** `review.create` (no protocol templates) |
| rename, teamSave | **v2** `review.update {title, team}` |
| protocolSave | **partial** `review.update {protocol}` (no protocol versions, no re-screen flags) |
| archive, importReview, lookup, protocolImpact, templateRead, formTemplates, criteriaSuggestions | **port** (`store.rs`, `templates.rs`, `logic.rs`, `views.rs`) |
| stamp | **partial** replaced by the `review.changed` fact and database revisions; no action |
| linksForSource, linkSuggestionsForSource | **port** (source page links: rows bound to sources make this a query of the records database by subject) |

### Import, search, dedupe (14)
| v1 | v2 |
|---|---|
| importRecords | **v2** `review.records.add` |
| importDbRun | **partial** `review.search.import` (all records; choosing keys and "only new" to port) |
| importLibrary | **partial** `review.records.addFromLibrary` (by ids; by query to port) |
| searchSave | **partial** searches are kept in the spec; the strategy editor action to port |
| previewFile, importFile, importInbox, dbRuns, batchRemove, batchOrigin, recordOrigin | **port** (`import.rs`, `ops.rs`; files through the `bibtex.records` seam) |
| pairs, pairResolve, duplicates | **partial** duplicates are found and marked on import; reviewing, unfolding and the pairs queue to port |

### Records, screening (23)
| v1 | v2 |
|---|---|
| decide | **partial** `review.decide` (one reason per full-text exclusion; multiple reasons, note and evidence to port) |
| resolve | **v2** `review.resolve` |
| retract | **v2** `review.decide {decision: null}` |
| prisma | **v2** `review.prisma` |
| audit | **v2** `review.history` (database cell history) |
| studies | **v2** the records database's Included view |
| records, queue, record | **partial** database windows (`database.window`, viewer filter `notMine`); a single row's blind masking to do |
| recordEdit | **v2** `database.apply` on the records database |
| undo | **partial** the library's ⌘Z steps database edits; a review-scoped "undo my last decision" to port |
| recordsRemove, studyLink, fillMissing, enrich, reopen, note, labels, flagsClear, pilotCreate, pilotSet, assign, agreement | **port** (`ops.rs`, `selection.rs`, `rules.rs`, `logic.rs`) |

### Full texts (10)
| v1 | v2 |
|---|---|
| fulltext (status) | **partial** `review.records.retrieval` |
| fulltexts, fulltextMatch, fulltextCsvRead, fulltextAttach, fulltextDetach, fulltextInfo, fulltextToLibrary, fulltextCheck, fulltextReconcile | **port** (files through `library.files`; included rows are bound to library sources, so attaching goes to the source) |

### Library links, sync, highlights (14)
| v1 | v2 |
|---|---|
| linkLibrary | **partial** included records are bound to library sources (`review.extraction.include`); linking earlier and choosing the source to port |
| linksRefresh, linkChanges, linkDiff, linkPending, linkTake, linkSuggestions, linkConfirm, linkReject, linkUnlink, linkUndo, highlights, highlightsApply, highlightsCarry | **port** (`library_sync.rs`, `host/library_links.rs`) |

### Extraction (11)
| v1 | v2 |
|---|---|
| extraction, extract | **v2** extraction databases (`review.extraction.create`, `database.apply`) |
| completeForm | **partial** a done column per database (`setDoneColumn`); action to add |
| formPreview, selectionTargets, parseSelection, xpilotCreate, xpilotClose, xpilots, contacts, contactSave | **port** (`selection.rs`, `xpilot.rs`) |

### Analysis, synthesis, exports (15)
| v1 | v2 |
|---|---|
| analyse, analysisSave | **v2** `review.analysis.run`, `review.analysis.save` (Key, R, Python) |
| exportR | **v2** `review.analysis.export` (R and Python projects) |
| outcomes | **partial** the spec's analyses; per-outcome listing to add |
| moderators, synthesis, convert, conversionKinds, robAnalyse | **port** (engines kept: `metareg.rs`, `sensitivity.rs`, `dependence.rs`, `pubbias.rs`, `conversions.rs`; their actions and figures to add) |
| revmanExport, studiesExport, bundle, migratePreview, migrate, export | **port** (`revman.rs`, `export.rs`, `interop.rs`, `migrate.rs`) |

### Risk of bias (13)
| v1 | v2 |
|---|---|
| robTools, robOverview, robAssessment, robAnswer | **v2** `review.rob.tools`, `.assessments`, `.answer` |
| robSetup | **partial** `review.rob.setup` (several assessors and blinding to port: person cells per judgement) |
| robFinal | **v2** `review.rob.judge {domain: overall}` |
| robEvidence | **partial** `support` text per domain (quotes with page positions to port) |
| robPlots | **v2** `review.output.render {kind: rob}` |
| robStudy, robComplete, robToolSave, robToolDelete | **port** (custom tools are packages the user saves) |
| robMigrate | **approval needed**: v1 assessments have no v2 data to migrate |

### GRADE (7)
| v1 | v2 |
|---|---|
| gradePreview | **v2** `review.grade` |
| gradeSof | **partial** `review.output.render {kind: sof}` (ratings passed in, not stored) |
| gradeOverview, gradeOutcome, gradeSet, gradeDelete, gradeOrder | **port** (store ratings in the spec or a GRADE database) |

### Citation chasing (5), AI (3 + 2 main), conduct (3), reporting (10)
| v1 | v2 |
|---|---|
| chaseView, chaseStart, chaseStatus, chaseCancel, chaseImport | **port** (`chasing.rs`; deliver into records as searches of kind `citations`) |
| aiUse, aiAuditDraw, aiAuditClose, aiSuggest (main), aiExtract (main) | **port** (`ai.rs`, `ai_audit.rs`, `main/plugin.ts`; suggestions as suggestion columns in the databases via `org.key.ai.completion`) |
| fulltextBytes (main) | **port** |
| conduct, conductDismiss, conductRetractions | **port** (`conduct.rs`) |
| checklist, checklistNote, protocolDoc, protocolRegister, protocolUnregister, searchReport, searchSource, searchPeerReview, searchPrior, reportExport | **port** (`checklist.rs`, `protocol_doc.rs`, `search_report.rs`, `reporting.rs`); v2's snippets cover part of the methods text |

### Host commands without actions
`review_ai_request`, `review_ai_answer`, `review_ai_extract_request`, `review_ai_extract_answer`,
`review_revman_check`, `review_reader_follow`: **port** with their features. **Breakage on this
branch**: main's `index.ts` still calls `review_reader_follow` on `review-changed`; the command
no longer exists, so that call fails quietly (caught; readers of a linked pair's shared file stop following its replacement). The review browser pane is v1 UI.

## 2. UI entry points

| v1 (91c82082) | v2 |
|---|---|
| View `review` (ReviewPage, tabs Overview, Setup, Sources, Title & abstract, Full text, Extraction, Risk of bias, Analysis, Certainty) | **port** (parked behind `LEGACY_REVIEW_UI`) |
| Sidebar section "Reviews" | **port** |
| Hosts `review-sheets` (new review, send to review) | **port** |
| Palette "New systematic review…", "Open review file…" | **port** |
| Selection action "Send to review…" (library, Inbox) | **port** |
| Seams `org.key.review.source` (source page), `org.key.review.send` (database search) | **port**; v2 provides `org.key.review.v2` |
| Review actions menu (rename, export review/screening/audit CSV, save protocol template, PRISMA checklist, export checklist/methods/protocol/search report, Covidence/Rayyan import, archive, delete) | **port** |
| Reader, marks, in-pane browser, library link, link sync, not-retrieved sheet, cheat sheet, AI suggestion | **port** |
| Forms editor, pick-from-text, AI extract, extraction pilots, contacts, conversions | **port** |
| RoB assess (questions, quotes, ⌘↩), plots, blinding, tool editor | **port** (engine v2) |
| Forest, leave-one-out, HK, subgroups, RoB control, advanced synthesis (bubble, contour funnel, influence, Baujat, cumulative), bundle, RevMan | **partial** forest and funnel figures v2; the rest port |
| GRADE outcomes and SoF views | **port** |
| Help texts `help-review.ts`, `help-review-synthesis.ts` (shell) | kept; to be reworded for v2 surfaces |

## 3. Keyboard shortcuts (screening, extraction, RoB)
I/E/M (configurable), 1–9/A… criteria, 0 other, Enter, Esc, J/→, K/←, U and ⌘Z, N, ?, label keys,
reader 0/Backspace/Esc, ⌥↑/⌥↓, ⌥S, ⌘↩: **port** (UI pass).

## 4. Per-review settings
| v1 | v2 |
|---|---|
| Reviewers per record | **partial** one value for both stages (`protocol.reviewersPerRecord`); per stage to add |
| Blind screening | **v2** `protocol.blind` (person cells) |
| Conflicts by any reviewer or a third person; roles owner/reviewer/tiebreaker | **partial** roles lead/reviewer/arbiter; "any reviewer resolves" to add |
| Maybe allowed per stage, rule suggestions, AI assistance, mirror marks as highlights, keep linked records in step, auto-advance, decision and label keys | **port** |
| RoB: tool, assessors, blinding | **partial** tool v2; assessors and blinding port |

## 5. Imports and exports
| v1 | v2 |
|---|---|
| Records .ris .bib .bibtex .nbib .txt .xml .csv .tsv .json .medline | **port** (`bibtex.records` seam) |
| Review file .json (export and open), Covidence/Rayyan CSV migration, RoB tool JSON, full-text CSV | **port** |
| Exports review, screening, audit, template, prisma-checklist, methods-draft, protocol, search-report, prisma, extraction, extraction-long, dictionary, outcomes, outcome-table, sof-html/md/csv, grade-csv; studies RIS/BibTeX/CSV; R project, RevMan, bundle | **partial** PRISMA (SVG, PNG, TikZ, LaTeX), SoF and study tables (HTML, LaTeX, Markdown), R and Python projects are v2; the rest port |
| Figures SVG and PNG | **v2** |

## 6. Elsewhere in the app
| v1 | v2 |
|---|---|
| `renderer/source-full-texts.tsx` review links, `plugins/org.key.literature/ui/db-results.tsx` Send to review | consumers kept; providers port |
| main `index.ts` review section, `review-reveal`, review browser, `review_reader_follow` | **port** (see the breakage above) |
| preload `review-changed`, `review-reveal` channels | kept |
| `action-specimen-model.ts`, `shell-review-specimen.json`, `shell-specimen.tsx` review specimens | v1 data; redo with the UI |
| `scripts/smoke-review*.cjs` (8) | v1; redo with the UI |
| `docs/review-design.md`, `docs/review-sync.md` | superseded by review-v2.md once ported |
