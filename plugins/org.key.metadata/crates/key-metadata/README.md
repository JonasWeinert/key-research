# key-metadata

org.key.metadata's crate (docs/architecture/plugin-packages.md §21): the OpenAlex worker and its
requests (`lookups.rs`, from the desktop host's `openalex.rs`), Crossref and Semantic Scholar title
matches, "Update metadata…" and the retraction notices with their weekly recheck
(`retractions.rs`, from the host's `hygiene.rs`), site, journal and publisher icons (`icons.rs`,
from the host's `site_icons.rs`), and the address of a scholarly article's PDF built from its
page's address (`pdf.rs`, `urls.rs`, from `key-scholar-access`).

`direct_pdf` is Key's own: each rule is a publisher's public address scheme, the link behind its
own "Download PDF". Find PDF's open-access chain tries it before the page and institutional access
(org.key.access) offers it with its routes, both through the host (`metadata_direct_pdf`, the
`metadata.scholarAccess` seam's `directPdf`). The answer is a candidate: whoever fetches it checks
that a PDF came back.

What lookups find is stored on the library's shared rows in key-store (`openalex.rs`,
`identify.rs`, `refresh.rs`, `retractions.rs`, `icons.rs`), which the library's lists, filters,
formulas and pages read; turned off, the plugin asks nothing and that data stays as it is.
