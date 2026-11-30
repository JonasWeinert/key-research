# Real-page evidence

`inventory.json` records 63 capture attempts on 2026-11-30. There are 59 HTML
captures; four news/podcast discovery attempts produced no page. Do not turn a
failed capture into a fixture for the article that was intended.

`fixtures/*.html` retain bibliographic head tags, pruned JSON-LD, short bylines,
headings and microdata. They omit executable scripts, session tokens, full
article bodies, transcripts, comments and recommendations in structured data.
Provenance SHA-256 values distinguish the full local capture from the committed
trim. Full pages/screenshots remain in ignored `target/page-corpus`.

Each `*.expected.json` is an independent evidence transcription. The metadata,
structured records and bylines were inspected before the Rust extractor was
changed. `evidence` names the selected vocabulary/path for every field. Null
means no usable evidence was selected; it is never an instruction to invent the
intended article's facts. `abstract` holds a short prefix to test precedence and
HTML removal without committing the whole abstract. Dates retain their source
precision; later comparisons may normalize separators but must keep the date's
meaning. Authors are the chosen ranked evidence, not recommendation bylines.

The corpus contains important conflicts:

- Nature/Springer have print dates and earlier online dates. The publication date
  is the default; missing day precision can be filled from another compatible
  publication date, not an incompatible online date.
- bioRxiv's placeholder 2020/01/01 publication date conflicts with its explicit
  citation_date and DC.Date, 2020-03-27. The explicit posted date is the useful one.
- ACM's DC creators concatenate surnames and given names. They are recorded as
  page evidence, not treated as correctly parsed people. Registry enrichment
  must repair them without a bespoke name-splitting guess.
- AP/WIRED/Spiegel expose inconsistent visible/social/JSON-LD titles. The fixtures
  preserve the conflict; the expectations select the bibliographic JSON-LD title.
- NPR's page is a podcast episode wrapped in NewsArticle metadata. Its explicit
  JSON-LD author is Allison Aubrey; the visible byline also names Regina G. Barber.
- Quanta's first byline is Jay Bennett; later bylines belong to related stories.
- Wikipedia's headline is a definition; its name is the actual entry title.
- The APA response has an empty document, not the requested paper's metadata.
- The FT capture is a subscription barrier. Le Monde and other news pages can
  expose valid metadata while restricting the body; preserve those facts.
- Elsevier's final PII address has no DOI. The original requested DOI remains in
  `originalUrl`, but cannot be recovered from a final address alone. Tests must
  state whether the original URL is available.

Refresh full pages with `scripts/refresh-page-corpus --out <ignored-directory>`;
`--plan` prints the exact URL list without starting a browser. Regenerate trims
with `node scripts/trim-page-corpus.mjs <full-directory>`. This never regenerates
expectations: inspect new evidence and edit them deliberately. The old capture
scripts remain as historical inputs; new capture is headless, bounded to three
pages at once, uses no user profile, and records navigation failures.
