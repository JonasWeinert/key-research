# Layout: PP-DocLayoutV4 int8 as the structure authority

Status: steps 1–9 implemented, 2026-12-07 (not committed when written). Step 10 (fine-tuning) is
dropped, and so is further opendataloader-bench work. See "What was built" at the end.

## Why

Key reads a PDF's layout with its own rules (opendataloader-pdf-rs, a Rust port of
opendataloader-pdf) and, optionally, the PP-DocLayoutV3 model. The model stays optional because
it is slow: about 510 ms per page on CPU. PP-DocLayoutV4 int8 does the same job in about 200 ms,
finds the same blocks, and also gives a reading order for the whole page.

Measured on an M2 Max, CPU only, ONNX Runtime with Key's settings (median per page, model only;
page render about 10 ms on top):

| Threads | V3 fp32 (ships today) | V4 fp32 | V4 int8 |
|---|---|---|---|
| 1 | 2104 ms | 1934 ms | 814 ms |
| 2 | 1118 ms | 1030 ms | 449 ms |
| 4 | 635 ms | 575 ms | 254 ms |
| 8 | 431 ms | 360 ms | 174 ms |
| all 12 cores | ~510 ms | ~445 ms | ~200 ms |

- 8 threads beat all 12: the efficiency cores slow every model down.
- CoreML gives nothing worth having; int8 on the Neural Engine returns broken results.
- On the bibliography page we checked, V4 found all 33 entries in the right order; our rules found 11.
- The bench was `experiments/layout-v4-demo` (Rust server and HTML page); it was deleted once the
  converter carried V4. Benchmark runs now use the converter's own CLI.

Model files:

- V4 int8: `stefanj0/PP-DocLayoutV4-int8-onnx`, file `PP-DocLayoutV4-int8-v2.onnx`, 63 MB,
  sha256 `1fb0d383…bd186`. Apache-2.0, from PaddlePaddle's weights.
- Same 25 labels as V3.
- Its reading order is not in the graph: `model_order.rs` in the converter ports transformers'
  decoder.

## Decisions

1. **Keep Key's own pipeline.** It stays the base: PDFium characters, opendataloader-pdf-rs and
   key-reflow's `Layout`. We do not rebase onto pdf-inspector, because:
   - Key anchors annotations, search hits, sentences, read aloud and OCR pages to PDFium's
     character order, and pdf-inspector reads characters with its own decoder, in runs of text.
   - Our pipeline does things pdf-inspector does not (see "Nothing may be lost").
2. **Borrow from pdf-inspector what measures better**, as an unmodified dependency or a vendored
   copy that follows upstream (version record, patch series, update script). No deep fork.
   What to borrow is settled by the comparison below.
3. **V4 int8 leads on pages it has read.** It decides the blocks, their types and the reading
   order. The rules then work inside each V4 region, on PDFium characters.
4. **Pages without the model keep today's rules-only path.** Every page produces the same
   `Layout` shape and records which path made it.
5. **Which pages get the model is decided by priority and budget, not by file size:**
   - A document the person opens: every page, nearest pages first.
   - Bulk indexing: rules on every page first, then V4 on the pages where it pays off:
     - the first page
     - the bibliography pages
     - pages where the rules are unsure: tables, figures, unclear columns, many footnotes
   - Idle time: the remaining pages through V4, in the existing refinement lane in key-index.
   - A page count acts only as a budget cap, so a 400-page book gets selective pages.

## Steps

Each step lands on its own, with its tests, and changes nothing a person can see unless it says so.

1. **Fix the numbered-reference split (independent of the model).** `leading_numeric_marker` in
   `document_semantics.rs` only looks at the start of a block, so a block holding entries 10–31
   becomes one entry. Split at "N." markers at the start of each line, using the block's lines.
   Add a test from PUBMED_30253764 page 11 (33 entries).
2. **Headings and ruled tables from pdf-inspector (independent of the model).** See the
   comparison below.
   - Port pdf-inspector's document-wide heading pass (`markdown/heading.rs`): repeated visual
     styles and numbering sequences back each other up.
   - Port its ruled and rectangle table detection with header-cell column assignment
     (`tables/detect_rects.rs`, `tables/detect_lines.rs`, `tables/grid.rs`).
   - It is MIT: vendor it with a version record, a patch series and an update script. Adapt it to
     our PDFium `TextLine`s; do not take its text extraction.
   - Drop the Title Case requirement in our own same-size heading rule.
3. **V4 int8 in the converter.**
   - In `onnx_layout.rs`:
     - Add V4 beside V3, recognised from the model's outputs.
     - Add quads, the query index, and the reading-order decoder ported from the bench, with its tests.
     - Map V4's 25 labels to the existing roles; they are the same labels as V3.
   - In key-models: the manifest entry for the int8 file. Rehost it in Key's own HF repo with its
     licence and attribution, the way V3 is hosted.
   - In `layout_helper.rs`:
     - Prefer V4.
     - Default the thread count to the number of performance cores; background work keeps its cap.
   - V3 keeps working until V4 has passed the checks below, then the manifest switches.
4. **Region-led assembly on model pages.** A new pass, used only when a page has V4 results:
   - Assign PDFium lines to V4 regions.
   - Take block types and the order from V4.
   - Run the existing rules inside regions: paragraphs, lists, headings, tables, equations, sentences.
   - Mark a region the rules disagree with strongly for review, without dropping the region.
   - V4 decides lists, equations and algorithms on its pages; the rules passes for them run only
     on pages V4 did not read. The text inside (lines, LaTeX, list items, titles) is still ours.
5. **References and citations inside regions.**
   - Entries come from V4 `reference_content` boxes, cut at PDFium characters.
   - The numbering and hanging-indent rules check them.
   - Lists across columns and pages follow V4's order.
   - In-text citations stay text rules (numeric, superscript, author–year), matched against those entries.
6. **First page.**
   - From V4's `doc_title`, `text` and `abstract` regions on page 1: title, authors, affiliations,
     corresponding author, abstract, keywords.
   - Check against the PDF's own DOI and metadata (`key-store/src/identify.rs`).
7. **Footnotes.** V4 `footnote` regions plus our existing marker rules: link note markers in the
   text to notes, and keep notes out of the reading flow.
8. **Tables.** On model pages, build tables only inside V4 `table` regions, using the detection
   ported in step 2 with our borderless rules as the fallback. This stops figures being read as
   tables. On pages without the model, a table needs ruled-grid evidence or must pass our
   existing borderless checks.
9. **Page selection.** The priority rules above in the layout helper and key-index's
   refinement lane, with the page's path recorded in `Layout`.
10. **Fine-tuning (dropped 2026-12-07).** Add an in-text citation class, trained on labels made from
   PMC JATS (`xml_fusion.rs` alignment) and from PDFs' own citation links. Keep V4's own
   predictions as labels for the other classes so they don't erode. First measure how often the
   text rules get citations wrong.

## Nothing may be lost

Every one of these keeps working on both paths. This list is checked before each step merges.

- Sentence geometry: read aloud, highlights.
- Equations, algorithms, lists.
- Tagged-PDF structure and MCIDs.
- JATS/TEI fusion.
- Alignment with the article's web page (`html_align`).
- Page labels.
- Tables continued across pages.
- Header, footer and page-number removal.
- Footnotes and endnotes.
- Reference lists and citation linking, including internal links and author–year.
- Heading levels.
- Figure and table crops in reading mode.
- The `Layout` JSON that key-reflow and key-index read.

## Checks before V4 replaces V3

- Fixture PDFs and the hard set from the comparison:
  - V4 int8's blocks and order are at least as good as V3's on every page we check.
  - Reference entries match the true count.
- Speed and memory of the layout helper measured (done with `/usr/bin/time -l` on the converter,
  since `scripts/bench-host.cjs` times library commands, not layout).
- Background indexing stays within its CPU budget.

## Comparison: us vs pdf-inspector

Run on 2026-12-07 with pdf-inspector 1.27.2 (rev `72a3cdf`), our converter at `main`, and V4 int8
at 8 threads on an M2 Max. Tools: the bench `experiments/layout-v4-demo` (`survey`, `mdgen`, `lines`),
since deleted.

### opendataloader-bench (200 one-page PDFs with ground truth)

NID is text and reading order, TEDS is tables, MHS is headings; higher is better. The rows from
the bench repo were measured by its authors on an M4.

| Engine | Overall | NID | TEDS | MHS | s/doc |
|---|---|---|---|---|---|
| Ours, rules only | 0.788 | 0.901 | 0.409 | 0.608 | 0.007 |
| Ours, rules + V3 | 0.799 | 0.893 | 0.480 | 0.635 | 0.759 |
| pdf-inspector | 0.870 | 0.911 | 0.800 | 0.777 | 0.005 |
| V4 int8 regions, PDFium text, no tables | 0.796 | 0.890 | – | 0.809 | 0.192 |
| opendataloader 2.2.1 (Java, the original we ported) | 0.831 | 0.902 | 0.489 | 0.739 | 0.015 |
| docling 2.84 | 0.882 | 0.898 | 0.887 | 0.824 | 0.762 |
| marker | 0.861 | 0.890 | 0.808 | 0.796 | 53.9 |
| opendataloader hybrid (with a model server) | 0.907 | 0.934 | 0.928 | 0.821 | 0.463 |

Per document: inspector beats us by more than 0.2 on 27 of 42 table documents and 44 of 107
heading documents. We beat it on 0 table and 7 heading documents. Reading order is close: inspector
is ahead by more than 0.1 on 20 documents, we are ahead on 8. On headings we are also more than 0.1
below the Java original on 45 documents and on tables on 17. Part of the gap comes from the port,
not from the approach.

V3 as it is wired today adds little: 0.799 overall at 0.76 s a page. The model only adjusts the
rules' blocks after the fact. That is why V4 leads the structure on model pages (step 4) instead of
being reconciled into it.

### Real library (63 PDFs, 796 pages, V4 int8 regions as the reference)

| Check | Ours | pdf-inspector |
|---|---|---|
| Region text found | 0.97 | 0.92 |
| Reading order (adjacent region pairs) | 0.92 | 0.90 |
| Block starts where V4 starts a region | 0.48 | 0.56 |
| V4 titles printed as headings | 0.40 | 0.53 |
| V4 reference entries printed separately | 0.28 | 0.54 |
| Header and footer text leaked into the body (lower is better) | 0.48 | 0.88 |
| Tables output (V4 finds 235) | 314 | 189 |
| Time for all files | 7.4 s | 4.3 s |

The footnote check in the survey undercounts us: we move notes into `[^…]` definitions, which the
check did not match. Read by hand, file 15's 26 notes come out cleanly. pdf-inspector has no
footnote handling.

### What the hard files show

- **Headings.**
  - Our same-size heading rule requires Title Case. Sentence-case bold subheadings are lost: file
    18's "Sample size determination", "Sampling technique" and "Data analysis", and bench doc 001's
    "Variants of sj Observer Models".
  - A chapter number set apart from its title ("7" … "Variants") is extracted as a separate line.
  - pdf-inspector backs a heading with other lines in the same style or numbering sequence across
    the document.
  - Neither of us finds file 15's "1. Introduction" … "6. Conclusions": body size, unknown weight, a
    font named `…ce1.B`. V4 tags all of them as `paragraph_title`.
- **Reference entries.**
  - Ours glues numbered entries into one paragraph: file 37 gives 4 entries where V4 finds 92, and
    PUBMED p11 gives 11 where it finds 33.
  - pdf-inspector has no reference logic; it just starts a new block at every line that begins
    with a list marker.
  - Author–year lists without numbers (Lancet Countdown, file 6: 357 entries) defeat both. Only V4's
    `reference_content` boxes split them.
- **Tables.**
  - We miss ruled tables the Java original finds: bench 119, 120, 121, 149.
  - On file 46 we glue a two-level header row into one cell; pdf-inspector assigns the header cells
    to their columns.
  - pdf-inspector also reads figures as tables (file 46's first table is a timeline figure). V4's
    `table` region rules that out.
- **Scanned papers with OCR text** (files 14, 39, 47): pdf-inspector outputs nothing, we read them.
  Its own text decoding also gives no per-character boxes, which read aloud, highlights and OCR
  anchoring need.
- **Text extraction bug.** On bench 121 our lines interleave the characters of two text lines
  ("1tu7b.eCsaraenfd…"). Rare: one bench file and no library file show it. To fix in
  `extract.rs` line building.

### What we borrow

| From pdf-inspector | Why | Where |
|---|---|---|
| Document-wide heading sequences (`markdown/heading.rs`) | MHS 0.78 vs 0.61; sentence-case headings | Step 2; rules-only pages, and as the check inside V4 title regions |
| Ruled and rectangle tables with header-cell columns (`tables/detect_rects.rs`, `detect_lines.rs`, `grid.rs`) | TEDS 0.80 vs 0.41 | Step 2; inside V4 `table` regions on model pages (step 8) |
| A new block at each list-marker line | Its reference entries come out separate | Step 1, our own code |

What we keep: PDFium text and character geometry, our header and footer removal (leaks 0.48 vs
0.88), footnotes, OCR-layer reading, sentences, equations, tagged PDF and JATS/TEI fusion.

V4 regions alone reach the best heading score of the fast engines (MHS 0.81) at ~0.19 s a page.
The plan stays: V4 leads on model pages, the rules above run inside its regions, and the ported
heading and table passes cover the pages without the model.

### Port defects to fix, separately from borrowing

- The same-size heading rule's Title Case requirement (above).
- Chapter numbers split from their titles.
- Ruled tables the Java original finds and we do not (bench 119, 120, 121, 149); compare against
  the Java `TableBorder` code.
- Interleaved characters in `extract.rs` line building (bench 121).

## What was built

Converter (`plugins/org.key.pdf/crates/opendataloader-pdf-rs`):

- `onnx_layout.rs` runs V4 int8 beside V3; the model kind comes from the file's inputs and
  outputs. V4 renders the page at about 1600 px on the long edge, area-resizes to 800×800, keeps
  each query's best class at score 0.40 or more, and orders the boxes with `model_order.rs`.
  Threads default to the performance cores (`KEY_LAYOUT_THREADS` overrides).
- `regions.rs` assembles every page V4 read: the rules' repaired lines go to the smallest V4
  region holding them, and the blocks follow V4's order. It handles:
  - reference entries per `reference_content` box, with lines below an entry in the
    `reference` container joined to it;
  - footnotes split at note markers; unmarked lines in a note region stay text;
  - figure text after the figure (charts and images); logo and seal text dropped;
  - tables inside V4 table regions: the rules' or pdf-inspector's table, else a span grid
    whose columns must line up (justified prose is refused);
  - the rules' tables V4 saw nothing at are kept; leftover lines are placed by geometry.
- `document_semantics.rs` splits numbered references at each line's own label (step 1).
- `heading_sequences.rs` and `layout.rs` carry the port of pdf-inspector's heading pass
  (numbering runs, shared heading styles, bold faces by name) (step 2).
- `inspector_tables.rs` uses pdf-inspector 1.27.2's public table detectors as a pinned
  dependency, with page rectangles read from the content streams (step 2).
- `ModelPages::Selected { budget }` and `select_model_pages`: the first page, the pages from
  the last reference heading on, then pages with tables or figures (step 9).
- `Document.layout_model` and `layout_model_pages` record which model read the document and
  which pages its regions made. Footnote definitions in Markdown follow a rule, not a "Notes"
  heading.

- Lists, equations and algorithms on V4 pages come from V4 regions: marker-led `text` boxes in
  one column join into one list, a `text` box with a lead-in splits into a paragraph and a list,
  `display_formula` becomes an equation with `reconstruct_formula` LaTeX and the label from the
  `formula_number` box beside it, and `algorithm` takes its title from its first line or the
  one-line block V4 set above it. `recognize_lists`, `recognize_display_equations` and
  `recognize_algorithms` skip those pages; inline equations still run everywhere.
- Disagreements are recorded as `Disputed` semantic regions with a reason: `table-without-grid`,
  `table-in-figure`, `table-in-text` (a rules table inside a V4 text box is dropped and read as
  text) and `text-outside-regions` (three or more lines no region holds). Lines inside a rules
  table's box that no cell holds are kept as text.
- `to_markdown` writes a table with merged or multi-line cells as an HTML `<table>` inside the
  Markdown (`rowspan`, `colspan`, `<br>` between lines, header rows in `<thead>`); plain grids
  stay pipe tables.
- `front_matter.rs` reads page 1's regions into `Document.front_matter` (title, authors,
  affiliations, corresponding author, abstract, keywords), carried to `Layout.front`.

Library (`key-store` `fill_from_first_page`, called by key-index after the structure is stored
and by the OpenAlex path once a lookup ends):

- Waits while a lookup is pending, requested or waiting, or failed with a retry due.
- Fills only when the first page's title matches the item's (similarity 0.8 or more), or when the
  title is still the file name: then the title too. Abstract only if empty, authors only if there
  are none, never a field the person edited. Keywords, affiliations and the corresponding author
  stay in the origin record. Every change goes through `reconcile` and is journalled.

App:

- key-models: `pp-doclayoutv4-int8` from `JonasWeinert/key-pp-doclayoutv4-int8-onnx` (pinned
  revision, SHA-checked); V3 is retired and its folder removed once V4 is ready.
- Layout helper: V4 first, V3 download as a fallback until V4 arrives; background classes read
  at most 12 chosen pages (`--model-pages 12`).
- Engine strings: `layout-v4` for V4, `layout-onnx` for V3. PDFs read by V3 count as outdated
  and are re-read when V4 arrives. Reading mode asks for regions on pages V4 skipped.

opendataloader-bench (200 one-page PDFs), converter CLI, M2 Max:

| Engine | Overall | NID | TEDS | MHS |
|---|---|---|---|---|
| Rules only, before | 0.788 | 0.901 | 0.409 | 0.608 |
| Rules only, now | 0.869 | 0.909 | 0.667 | 0.815 |
| V4 regions, now | 0.875 | 0.906 | 0.721 | 0.826 |
| pdf-inspector 1.27.2 | 0.870 | 0.911 | 0.800 | 0.778 |

Library check (63 PDFs, 884 pages, every page read by V4, M2 Max): no errors; median words lost
against the rules 0.1%; disputes: table-without-grid 39, table-in-figure 27, table-in-text 16,
text-outside-regions 12. First page found a title in 58, authors in 48, an abstract in 41 and
keywords in 15. Equations 70 → 176, footnotes 93 → 146, reference lists 120 → 151; lists 45 → 35,
mostly reference entries the rules had called lists.

Helper speed and memory (converter CLI, M2 Max):

| PDF | Rules only | V4, all pages, 8 threads | V4, 12 chosen pages, 4 threads |
|---|---|---|---|
| 5 pages | 0.06 s, 36 MB | 1.2 s, 533 MB | 1.6 s, 531 MB |
| 11 pages | 0.07 s, 37 MB | 2.2 s, 541 MB | 3.2 s, 544 MB |
| 54 pages | 0.65 s, 95 MB | 11.5 s, 533 MB | 4.3 s, 553 MB |

Peak memory is the model session (about 500 MB) and does not grow with the page count.

Known limits:

- Background indexing reads 12 chosen pages per document; the rest of a long document is not
  read by V4 later unless the person opens it (reading mode asks for regions then).
- Raw lines that weave two tight rows together (bench …121) are still produced by the line
  builder; the rules repair them for paragraphs, and table detection refuses them.
- pdf-inspector's best tables (bench …132, …147, …150) come from parts its public API does
  not expose.
- Running headers and footers are dropped from the Markdown, which the bench counts against us
  (…027–…031).

