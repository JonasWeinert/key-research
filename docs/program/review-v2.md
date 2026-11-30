# Review v2: systematic reviews and meta-analysis on Key's databases

Status: design (phase 1) and engine (phase 2, `wave/review-v2`). The UI pass follows the F
design tokens and UX batch B. There were no reviews to migrate: the old `reviews.sqlite3`
event log, its 145 `library.review.*` actions and its engine modules are removed.

## 0. In one paragraph

A review is a handful of ordinary Key databases (records, extraction, one per risk-of-bias
tool) plus a small review spec that names them and holds the protocol. Screening is a board
over the records database, the overview is its table, extraction forms are database schemas,
and PRISMA counts are database queries. What reviews needed and databases lacked (blinded
per-reviewer cells, conflict detection, an audit trail, bulk paging) is added to the databases
as general features any database can use. Risk-of-bias and certainty tools are data packages
with their citation, licence, items, answer options, a judgement algorithm and a report
template. Analyses run behind one interface in Key's own Rust engine, the user's R (`renv`) or
the user's Python (`uv`), and all three return one result shape. Every output (PRISMA,
tables, figures, snippets) is a typed action that produces SVG/PNG/HTML/DOCX-ready/LaTeX
payloads for Key's DOCX editor, notes and the browser add-on, with a link back so "refresh
from review" can replace it.

## 1. Data model on databases

### 1.1 The review spec

One K2 plugin-data record per review (collection `reviews`, scope plugin, manifest `data`):

```json
{ "id": "rv_…", "title": "…", "createdAt": 0,
  "databases": { "records": "<db id>", "extraction": ["<db id>"], "rob": {"rob2": "<db id>"} },
  "team": [{ "id": "p_…", "name": "…", "role": "lead|reviewer|arbiter" }],
  "protocol": { "question": "…", "pico": {…}, "eligibility": [{ "id", "label", "kind": "include|exclude" }],
                "registration": "…", "screening": { "reviewersPerRecord": 2, "blind": true } },
  "searches": [{ "runId", "connector", "query", "at", "count", "label" }],
  "analyses": [{ "id", "runner": "key|r|python", "spec": {…}, "lastResult": {…} }],
  "outputs": [{ "id", "kind", "options", "insertedInto": [{ "target", "anchor" }] }] }
```

Each database is a normal library item (kind `database`), so it appears in the sidebar, can be
opened, filtered, grouped and exported like any other. Deleting a review leaves its databases
(they are the user's data); the UI offers to delete them too.

### 1.2 Records database

Rows are candidate records. A row's `subject` is set to the library source once the record is
included (or matched to a library item), so formulas, rollups and lookups reach the source.

| Column | Type | Notes |
|---|---|---|
| `title` | title | |
| `authors`, `venue`, `abstract`, `keywords` | text | |
| `year` | number | |
| `doi` | url | normalised `https://doi.org/…` |
| `ids` | text | PMID, PMCID, arXiv, provider ids (JSON text) |
| `found` | multiSelect | search labels that found it (one option per search) |
| `stage` | select | `identified`, `duplicate`, `screening`, `fulltext`, `included`, `excluded` |
| `tiab` | personCell (blind, audit) | title/abstract decision per reviewer: include, exclude, maybe |
| `ft` | personCell (blind, audit) | full-text decision per reviewer |
| `tiabFinal`, `ftFinal` | select (audit) | the resolved decision (agreement or arbiter) |
| `reason` | select (audit) | exclusion reason, options from the protocol's eligibility |
| `duplicateOf` | relation (self) | set when deduplication folds a record into another |
| `fulltext` | select | retrieval: `found`, `requested`, `notRetrieved` (PRISMA "reports not retrieved") |

Views created with the database: **Screening** (board grouped by `stage`, filtered to the
viewer's pending records), **Conflicts** (table, `tiab` op `conflict` or `ft` op `conflict`),
**Overview** (table of everything), **Included** (table, `stage is included`).

Screening a record is one typed action, `review.decide`, which writes the viewer's own entry in
`tiab`/`ft` (a person cell, §1.5), recomputes agreement against `reviewersPerRecord`, writes the
final decision when the reviewers agree, and moves `stage`. Disagreement leaves the final empty;
the conflict op shows it; `review.resolve` (arbiter or lead) writes the final with a reason.

### 1.3 Extraction databases

The form is the schema: each field is a column (`text`, `number`, `select`, `multiSelect`,
`checkbox`, `date`), plus `formula` and `rollup` columns for derived values (e.g. a log odds
ratio from four cells, or the number of arms per study as a rollup over a child database).
Rows are bound to included sources (`subject` = the library source) and are added when a
record is included (the review adds the row; a database `autoAdd` rule over "included" is the
long-term seam, §1.6). Multi-arm and multi-outcome data use sub-rows (`parentId`), which the
databases already support. Effect data for analyses comes from a declared mapping:
`{ measure: "OR", ai: "<col>", bi: …, ci: …, di: …, study: "title", subgroup: "<col>" }`.

### 1.4 Risk-of-bias databases

One database per tool in use, rows bound to included sources (or to an extraction row when the
tool assesses a result, as RoB 2 does). Columns are generated from the tool package (§2): one
`select` per signalling question with the tool's answer options, then per domain
`<domain>.suggested` (formula-free, written by the algorithm), `<domain>.judgement` (select,
audit), `<domain>.reason` (text, required when the judgement differs from the suggestion),
`<domain>.support` (text: quotes and page references), then `overall.suggested`,
`overall.judgement`, `overall.reason`. Answering a question (`review.rob.answer`) reruns the
domain algorithm and writes the suggestion; setting a judgement that differs from it without a
reason is refused.

### 1.5 Database features added (general, not review hacks)

All four are in `key-store` (`crates/key-store/src/databases/`), usable by any database.

| Feature | Before | Added |
|---|---|---|
| Per-person, blinded cells | none | column type `personCell`: the value is `{personId: value}`; config `{options, blind, required, revealTo}`. Op `setPersonCell {rowId, columnId, person, value}` writes one person's entry and leaves the others. `ViewSpec.viewer` masks other people's entries in blind columns (`{"$hidden": n}`) unless the viewer is in `revealTo`; `mask_person_cells` does the same for single-row reads. |
| Conflict detection | none | `personCell` operators `conflict` (at least `required` entries that differ), `agree` (at least `required`, all equal), `pending` (fewer than `required`), `mine` (the viewer has an entry); `person_cell_state(value, required)` answers `empty/pending/agree/conflict` for any caller. The state sorts. |
| Audit trail of decisions | journal only (undo; no actor, pruned) | migration `023_database_cell_history.sql`: `db_cell_history(database_id, row_id, column_id, person, actor, before, after, at)`, written inside the same transaction for columns whose config has `audit: true`; `apply_database_ops_by(…, actor)` names the actor; `database_cell_history(db, row?, column?)` reads it. Undo of an audited write is itself recorded. |
| Paging at 10k+ rows | windows over chunked snapshots (`database_snapshot_start/next`, `window`) | verified with a 12k-row test (filter, sort and window under a second in debug) and a bulk `addRow` import of 12k rows in one apply. Nothing else was needed. |

Not added (not needed by reviews, or a later step): per-row permissions (Key is single-user per
workspace; blinding is a view of who sees which entry, not access control), and a `when`
condition on auto-add rules for "included" (§1.6).

### 1.6 Search delivers into records

`review.search.import {reviewId, runId}` reads the run through the `literature.runs` seam
(`results`, pages of 2000, the run's own dedupe on), and adds each record as a row. Duplicates
use the library's detector (`key_store::duplicates`): `WorkIndex` against the records already in
the review (a hit is added with `stage = duplicate` and `duplicateOf`, so PRISMA counts duplicates
removed and the user can undo a wrong fold), and `Store::find_duplicates_for` against the library
(a hit binds the row's subject to the library source, so nothing is imported twice).
`review.records.addFromLibrary {reviewId, filters}` uses the database's own `addMatching` seam
(`database_add_matching`) and records the addition as a search of kind `library`. The search
itself (strategy, connector, date, count) is appended to the spec's `searches`, which feeds the
PRISMA-S style methods snippet. Later: a database search run can target a review directly
(the literature plugin's "Send to review" seam becomes a call to `review.search.import`).

### 1.7 PRISMA counts are queries

`review.prisma` counts rows of the records database by `found`, `stage`, `tiabFinal`, `ftFinal`,
`reason` and `fulltext` (one pass over the snapshot): identified per source, duplicates removed,
screened, excluded at title/abstract, sought for retrieval, not retrieved, assessed for
eligibility, excluded with reasons (grouped), included. Other methods (citation chasing,
registers) are searches of kind `other` and fill the right-hand column of PRISMA 2020.

## 2. Risk-of-bias and certainty tools as data packages

### 2.1 Package format

`plugins/org.key.review/crates/key-review/rob-tools/<id>.json`, validated at load:

```json
{ "id": "rob2", "version": "2019-08-22", "name": "RoB 2", "design": "Randomised trials",
  "citation": { "token": "[@sterne2019rob2]", "csl": { CSL-JSON } },
  "licence": { "name": "CC BY-NC-ND 4.0", "url": "https://creativecommons.org/licenses/by-nc-nd/4.0/",
               "source": "https://www.riskofbias.info/…", "checked": "2026-11-30",
               "wording": "verbatim" | "labels", "attribution": "…" },
  "url": "official form",
  "answers": { "yn5": [{ "id": "Y", "label": "Yes" }, …] },
  "levels": [{ "id": "low", "label": "Low risk", "tone": "green" }, …],
  "domains": [{ "id": "d1", "label": "Randomisation process",
                "items": [{ "id": "1.1", "label": "Key's short label", "wording": "official text or null",
                            "answers": "yn5", "ask": { "when": "1.2 in [Y,PY]" } }],
                "algorithm": { "kind": "rob2.d1" } }],
  "overall": { "kind": "rob2.overall" },
  "report": { "template": "…{{tool.citation}}…" } }
```

`label` is always Key's own short label and `wording` the official text, kept apart so a
licence that forbids derivatives (ND) is honoured: Key never edits `wording`, and its help and
labels are visibly separate in the UI. Items are answered individually (one column each), with
conditional items (`ask.when`) shown only when their condition holds, as the tools' flowcharts
require. Generated reports always cite the tool (citation token plus the formatted reference),
name its version and licence and link the official form.

### 2.2 Licence findings and decisions

Key is non-commercial (the user's decision, 2026-11-30). Rule: ship the full official wording
where the licence allows free non-commercial redistribution (CC BY, CC BY-NC, CC BY-NC-SA, and
CC BY-NC-ND reproduced verbatim and unmodified), always with the attribution, licence name,
licence link and citation token, in the package and every generated report. Where
redistribution is not allowed at all or the licence is unclear, ship short labels, the citation
and a link to the official form.

| Tool | Version | Licence and source | Decision |
|---|---|---|---|
| RoB 2 | 2019-08-22 (parallel, cluster, crossover variants) | Tool: CC BY-NC-ND 4.0 (footer of every page at <https://www.riskofbias.info/welcome/rob-2-0-tool/current-version-of-rob-2>); BMJ paper (doi:10.1136/bmj.l4898) carries no CC licence (Europe PMC) | **Verbatim wording permitted.** Structure, answers and the official domain algorithms shipped now; wording vendored from the official template (§2.4) |
| ROBINS-I | 2016 | Tool: CC BY-NC-ND 4.0 (riskofbias.info); paper CC BY-NC 3.0 and says the tool "should not be modified for use" (<https://pmc.ncbi.nlm.nih.gov/articles/PMC5062054/>) | **Verbatim permitted** (unmodified). No official algorithm in 2016: suggestion is guided (worst domain overall) |
| ROBINS-I V2 | draft 2025-11-20 | CC BY-NC-ND 4.0 (<https://www.riskofbias.info/welcome/robins-i-v2>) | Verbatim permitted, but a draft: not shipped until final; tracked |
| ROBINS-E | 2024-03-24 | Tool CC BY-NC-ND 4.0 (riskofbias.info); paper CC BY-NC (<https://pmc.ncbi.nlm.nih.gov/articles/PMC11098530/>) | **Verbatim permitted.** Domains, levels (incl. "very high") and direction of bias shipped; worst-domain suggestion until the official algorithms are vendored |
| QUADAS-2 | 2011 (superseded by QUADAS-3, 2026) | Paper not open access; Bristol pages "All rights reserved" (<https://www.bristol.ac.uk/population-health-sciences/projects/quadas/history/quadas-2/>) | **Labels + citation + link** |
| QUADAS-C | 2021 | Paper not open access; no tool licence found (<https://www.bristol.ac.uk/population-health-sciences/projects/quadas/quadas-c/>) | **Labels + citation + link** (extension of QUADAS-2; not shipped alone) |
| Newcastle–Ottawa | unversioned | "© 2025 Ottawa Hospital Research Institute. All rights reserved." (<https://www.ohri.ca/en/who-we-are/core-facilities-and-platforms/ottawa-methods-centre/newcastle-ottawa-scale>) | **Labels + citation + link**; star counting is a scoring rule, shipped |
| JBI checklists | per checklist (e.g. RCT 2023) | "© JBI … All rights reserved. JBI grants use of these tools for research purposes only" (checklist files at <https://jbi.global/critical-appraisal-tools>) | **Labels + citation + link** (use is granted, redistribution is not) |
| CASP checklists | 2024 | CC BY-NC-SA 4.0 (<https://casp-uk.net/referencing/>; the checklist pages also say "All rights reserved", the referencing page is the explicit licence) | **Verbatim permitted** (non-commercial, share-alike: Key's package of CASP text is itself CC BY-NC-SA 4.0) |
| AMSTAR 2 | 2017 | Paper CC BY 4.0 (<https://pmc.ncbi.nlm.nih.gov/articles/PMC5833365/>); amstar.ca "All rights reserved" | **Full wording permitted**, taken from the BMJ paper (not amstar.ca). Official overall rule (critical items 2, 4, 7, 9, 11, 13, 15) shipped |
| GRADE | handbook 2013; usage criteria 2023 | Handbook: "Permission to reproduce or translate … should be sought from the editors" (<https://gdt.gradepro.org/app/handbook/handbook.html>); the Working Group discourages "modified GRADE approaches" (<https://www.gradeworkinggroup.org/>) | **Labels + citation + link.** Key implements the GRADE approach (domains, levels, SoF table) unmodified and cites it; no handbook text |

Sources were read on 2026-11-30. Each package records its source URL and check date, so a
licence change is a one-line package edit.

### 2.3 Algorithms

| Tool | Algorithm shipped |
|---|---|
| RoB 2 | the official per-domain algorithms (D1–D5, effect of assignment) and the overall rule (any High, or Some concerns in several domains that substantially lower confidence → High; Key suggests High at ≥3 Some concerns and says why) |
| ROBINS-I, ROBINS-E | worst-domain overall; domain judgements guided, not computed |
| QUADAS-2 | per domain: all signalling answers Yes → Low; any No → High suggested; any Unclear and no No → Unclear (the guidance's rule of thumb); applicability is a separate judgement |
| AMSTAR 2 | official overall confidence from critical flaws and non-critical weaknesses |
| Newcastle–Ottawa | star sum per section and total (no thresholds: they are not official) |
| JBI, CASP | no judgement algorithm (checklists); overall is the reviewer's |
| GRADE | start High (randomised) or Low (observational); minus one or two per serious or very serious concern in five domains; plus up to two for the three upgrade reasons; floor Very low, cap High |

The algorithm suggests; the reviewer decides. An override (a judgement that differs from the
suggestion) requires a reason and is kept in the audit trail.

### 2.4 Vendoring the official wording

Verbatim text must be exactly the official text, so it is never typed in from memory. Each
permitted tool's wording lives in `rob-tools/wording/<id>.json` (item id → official text) with
`rob-tools/wording/VERSIONS.md` (source URL, document version, retrieval date, file hash) and an
update script, `scripts/review-rob-wording.mjs`, that reads the official documents (the RoB 2
and ROBINS templates from riskofbias.info, AMSTAR 2's item table from the BMJ paper, CASP's
checklists) from a folder the user downloaded them to and writes the wording files. The engine,
reports and UI work with `wording: null` (labels), and switch to the verbatim text as soon as
the file is present. Running the script needs the documents downloaded once (a decision for
the user, §8).

## 3. Analysis and certainty runners

### 3.1 One interface

```rust
trait Runner { fn kind(&self) -> RunnerKind; fn run(&self, input: &AnalysisInput) -> Result<AnalysisResult, String>; }
```

`AnalysisInput` is exported from the extraction database through the review's effect mapping:
studies (id, label, subgroup, moderators, raw cells or yi/vi), measure, model (`fe`, `re`),
τ² method (`REML`, `DL`), Hartung–Knapp, level, subgroup and sensitivity choices. The same
input is written to disk for R and Python (`data/studies.csv`, `data/spec.json`).

`AnalysisResult` (one shape for all three, versioned `"shape": 1`):

```json
{ "runner": "key|r|python", "engine": "key-review 0.2 | metafor 4.x | statsmodels 0.14",
  "measure": "RR", "model": "re", "method": "REML",
  "pooled": { "estimate", "se", "ciLow", "ciHigh", "piLow", "piHigh", "z", "p", "scale": "log|raw" },
  "heterogeneity": { "q", "df", "pQ", "i2", "tau2", "tau", "h2" },
  "studies": [{ "id", "label", "yi", "vi", "ciLow", "ciHigh", "weight" }],
  "subgroups": [{ "name", "k", "pooled", "heterogeneity" }], "subgroupTest": { "q", "df", "p" },
  "egger": { "intercept", "se", "z", "p" }, "leaveOneOut": [...],
  "forest": { …derived from studies + pooled… }, "funnel": { points, pseudo-CI lines },
  "warnings": [], "log": "path/to/run.log" }
```

The UI, figures and snippets read only this, so they do not care which runner produced it.

### 3.2 Key (built in)

Key's Rust engine (`meta.rs`, kept from v1 with its metafor-matched tests): effect sizes (OR, RR,
RD, MD, SMD/Hedges' g, proportions with transforms, generic yi/vi), fixed and random effects
(REML, DL; Hartung–Knapp), I², τ², Q, H², prediction interval, Egger's test, subgroup analysis
with the between-subgroup Q test, leave-one-out sensitivity. Tested against metafor's `dat.bcg`
and `dat.normand1999` to 1e-4. GRADE summary of findings (`analysis::grade`) takes the pooled
result, the RoB database's judgements and the reviewer's domain ratings.

### 3.3 R and Python projects

`Analysis/<review-slug>/` in the workspace (a normal folder the user can open, edit, version,
zip as their reproducibility package):

```text
Analysis/<review>/
  README.md            what is here, how to rerun it outside Key, the citation of every package
  data/studies.csv     exported from the extraction database (column names = the mapping)
  data/spec.json       the analysis spec
  r/analysis.R         generated; metafor::escalc + rma (+ regtest, leave1out); writes result.json
  r/renv.lock          exact versions (renv::snapshot)
  python/analysis.py   generated; statsmodels.stats.meta_analysis; writes result.json
  python/pyproject.toml, python/uv.lock   exact versions (uv lock)
  results/<runner>.json  the AnalysisResult
  logs/run-<timestamp>.log  stdout and stderr of every run
```

- Detection: `Rscript` and `uv` (then `python3`) on PATH and in the usual install places; the
  answer lists versions and which packages are present (`review.runtime.detect`).
- Installing: never silent. `review.runtime.prepare` answers the plan (packages and versions to
  install into the project only: `renv` project library, `uv` `.venv`); the UI asks; the action
  with `confirm: true` installs. Nothing is installed into the user's global library.
- Licences: metafor (GPL ≥ 2), meta (GPL ≥ 2), renv (MIT), jsonlite (MIT); statsmodels
  (BSD-3), numpy (BSD-3), scipy (BSD-3), pandas (BSD-3). These run in the user's environment and
  are not distributed with Key. PyMARE (MIT) is the alternative Python engine with REML; it is
  listed as an option, statsmodels is the default (wider install base, BSD).
- Running: through the host's `process.run` seam (§3.4). Output streams to the run log and to
  the UI (`review.analysis.poll`). The script writes `results/<runner>.json`, which Key parses
  and validates against the shape.
- Editing: scripts are regenerated only when the user asks (`review.analysis.export {overwrite}`);
  otherwise Key reruns the user's edited script and records its hash in the result.

### 3.4 Process seam

There is no kernel process service plugins can use (file_run/file_terminal are PTYs for the
user's terminal). The host gains a seam `process.run` (`start {argv, cwd, env, network,
writable}` → id; `poll {id}` → output since the last poll, exit code; `cancel {id}`), confined to
the workspace (cwd under it), with a minimal environment, and on macOS run under `sandbox-exec`
with a profile that allows writes only to the project folder and the platform temp folder and
denies the network unless the run is an install the user confirmed. Runs hold a scheduler
permit (class `background`) so they share the ledger with other work. In the crate a `Process`
trait has the seam implementation and a direct one for tests.

## 4. Outputs into documents

### 4.1 Content and formats

| Output | Action | Formats |
|---|---|---|
| PRISMA 2020 flow diagram | `review.output.prisma` | SVG (default), PNG, LaTeX figure (`\includegraphics`), LaTeX TikZ (with `\usepackage{tikz}` and `\usetikzlibrary{positioning,arrows.meta,calc}`), DOCX-ready (image) |
| Study characteristics table | `review.output.studyTable {columns}` | HTML, DOCX (HTML paste into the editor), LaTeX (`booktabs` tabular), Markdown; custom columns from extraction, RoB and records databases |
| RoB summary (stacked bars) and traffic-light plot | `review.output.rob {tool, kind}` | SVG, PNG |
| Full-text retrieval coverage | `review.output.coverage` | table and SVG bar |
| Forest and funnel plots | `review.output.forest/funnel {analysisId}` | SVG, PNG |
| Summary of findings | `review.output.sof` | HTML, DOCX, LaTeX |
| Methods and results snippets | `review.output.snippet {section}` | text with citation tokens; HTML; LaTeX |

Every figure takes `format: "svg" | "png"` with SVG the default where the target accepts SVG
(Key's DOCX editor stores SVG with a PNG fallback; notes and HTML editors take SVG; Google Docs
and Overleaf's PDF pipeline get PNG for Docs and PDF/PNG or TikZ for LaTeX). PNG is rendered
from the same SVG (resvg, 2× scale by default, `scale` option).

### 4.2 Snippets

Commonly worded templates for methods (eligibility, information sources, search, selection
process, data collection, risk of bias with the tool's citation, synthesis methods with the
runner's engine and packages cited, certainty) and results (study selection with PRISMA
counts, study characteristics, risk of bias summary, synthesis with pooled estimates and
heterogeneity, certainty). Filled from the spec, searches, counts and analyses; placeholders
the review cannot fill are left as visible `[…]` markers, never invented. Citations are Key
citation tokens (`[@key]`), so the document's citation engine formats them.

### 4.3 Insertion and refresh

`review.output.insert {reviewId, output, target}` returns an insertion payload and, for Key's
own targets, performs it:

- **Key DOCX editor**: `office.engine.command` `input.paste` with HTML (tables, snippets) or the
  image (figures), wrapped in a bookmark `_KeyReview_<outputId>`; refresh finds the bookmark and
  replaces its content (`office.text.insert` with `anchor: bookmark:<name>`).
- **Notes**: HTML with a `key://review/<reviewId>/output/<outputId>` link-back attribute.
- **Browser add-on** (Overleaf, Google Docs, generic): the add-on's insertion pipeline
  (`document-api.js` `insert`) gains a `block` payload (`{html, text, latex, image}`) next to
  `citation`; Overleaf takes the LaTeX/TikZ text, Docs and generic editors the HTML paste. The
  link-back is a `key://review/…` href (HTML) or a `% key-review:<outputId>` comment line
  (LaTeX), which "refresh from review" finds and replaces.

The engine side (payloads, link-back markers, finding and replacing a marked block in LaTeX
and HTML text) is Rust (`outputs/insert.rs`); the DOCX bookmark wrap and the add-on block op
are the UI pass (§6).

## 5. API

All typed actions in the manifest, namespace `review.*` (API, MCP, CLI and agent callers see
them like any other action). Mutating actions declare `mutates`, deletions `destructive`.

| Group | Actions |
|---|---|
| Reviews | `review.list`, `review.create`, `review.get`, `review.update`, `review.delete` |
| Records | `review.search.import`, `review.records.add`, `review.records.addFromLibrary`, `review.decide`, `review.resolve`, `review.conflicts`, `review.history`, `review.prisma` |
| Extraction | `review.extraction.create`, `review.extraction.mapping`, `review.extraction.include` |
| Risk of bias | `review.rob.tools`, `review.rob.tool`, `review.rob.setup`, `review.rob.answer`, `review.rob.judge`, `review.rob.report` |
| Analysis | `review.runtime.detect`, `review.runtime.prepare`, `review.analysis.export`, `review.analysis.run`, `review.analysis.poll`, `review.analysis.result`, `review.grade` |
| Outputs | `review.output.prisma`, `.studyTable`, `.rob`, `.coverage`, `.forest`, `.funnel`, `.sof`, `.snippet`, `.insert`, `.refresh` |

Events (K6 facts published by the kernel from the host commands' notices, `facts.rs`):
`org.key.review.decided {reviewId, rowId, stage, person}`, `org.key.review.conflict`,
`org.key.review.resolved`, `org.key.review.robJudged`, `org.key.review.analysisFinished`, plus the
general `database.changed` for every write.

## 6. UI plan (built after F tokens and UX batch B, from shared kit components)

Reused as they are: the database board (screening; grouped by stage, card shows title, venue,
year, abstract, the viewer's decision), table (overview, conflicts, included, extraction), row
page (a record or a study with its extraction and RoB rows as related), filters and views.

Review-specific panels to build:

1. **Review home**: spec summary, team, counts, the PRISMA diagram live, next steps.
2. **Protocol sheet**: question, PICO, eligibility criteria (they become the exclusion reasons).
3. **Search import sheet**: pick a literature run or library filter; preview duplicates.
4. **Screening keys**: a decision bar under the board card and the row page (I/E/M, reason
   picker, keyboard), conflict resolution sheet for the arbiter showing both entries.
5. **RoB assessment panel**: domain by domain, signalling questions with official wording (ND
   text untouched) and Key's help visibly separate, suggested judgement, override with reason,
   support quotes from the PDF.
6. **Analysis panel**: runner switch (Key / R / Python), environment status and the install
   confirmation, run log stream, results with forest and funnel, "open folder".
7. **GRADE / SoF panel**.
8. **Outputs sheet**: choose output, format (SVG default, PNG; LaTeX figure or TikZ), target,
   insert; "refresh from review" in the DOCX editor and the add-on.
9. **History**: the audit trail per record.

What the old UI did that the UI pass must rebuild is listed in tracker.md (review v2 section).

## 7. What stays out

AI screening suggestions and AI extraction (v1 had them through the `org.key.ai.completion`
seam) are not in phase 2; they return as fill-style database columns (`org.key.fill`), which is
the general seam for AI-filled cells. Citation chasing, RevMan export, the PRISMA checklist and
the protocol document generator are not rebuilt in phase 2 (tracked).

## 8. Decisions for the user

1. Approve downloading the official RoB 2, ROBINS-I, ROBINS-E templates, AMSTAR 2's item table
   and the CASP checklists once, so the vendoring script fills the verbatim wording.
2. ROBINS-I V2 is a draft (2025-11-20): ship when final, or ship the draft labelled as such.
3. QUADAS-3 (2026) supersedes QUADAS-2; its licence is not stated: ask Bristol, or labels only.
4. Python engine: statsmodels (BSD, DL and iterated τ²; no REML) by default, PyMARE (MIT, REML)
   as the alternative.
