# Lane: office-media

Queue from `docs/program/roadmap-2026-12.md` §2.7, in order.

- [ ] V2 — BLOCKED: needs the ROBINS-E launch document (ROBINS-E_LAUNCH-VERSION_mar2024.pdf, linked from riskofbias.info as a Google Drive file Key cannot read without a download). ROBINS-I V2's flowcharts are already implemented and V2 is still a draft (20 November 2025); ROBINS-I (2016) has no algorithm. To unblock: put the PDF in `plugins/org.key.review/crates/key-review/rob-tools/downloads/robins-e/`.
- [x] V3 — meta-regression, three-level model, trim and fill and network meta-analysis in `templates/analysis.{R,py}`, answered in the shapes of `metareg.rs`, `dependence.rs` and `pubbias.rs`
- [x] V5 — `citations.scanText` (host, Rust) finds author–year, narrative and numeric citations and matches them to the library and the reference list; `citations.scan` (Key) looks the names up; `citations.cite` takes `replace {text, occurrence}`; the citations panel's Plain text section converts them. No menu bar entry yet: the menu bar is the app lane's S9
- [x] F7 — `documents.insertTargets` (multi, key-plugin-api); providers: Word documents (office), notes, the browser bridge and Copy (review); the outputs sheet reads the seam; `Target::File` and `Target::WordDesktop` in `outputs/insert.rs`. Files and the add-ins come with V1 and V4
- [x] V1 (files) — `Target::File`: `review.output.insert` with a `.tex` or Markdown `path` replaces the marked block or adds it at the end and writes the figure beside the file (SVG by default; `outputs/file.rs`); the open .tex and Markdown files are places through `documents.insertTargets` (org.key.files)
- [x] V6 — `openapiDocument` in `api-reference.mjs` (`docs/api/openapi.json`, generated with the reference, left uncommitted like the catalogue); `api-clients.mjs` generates `packages/clients/{python,r,js}` wrappers over hand-written cores; tutorials in `docs/api/tutorials/`; gate steps `api-clients` (regenerates the catalogue, then `--check`) and `api-clients-tests`
- [x] V4 — `office.citation.zoteroField` (Rust) builds Zotero's Word field code and LibreOffice reference-mark name; ODT/FODT open in round-trip mode and Zotero's reference marks are read and saved back as reference marks (`package::zotero_reference_marks`, as the engine writes them as bookmarks). Shared installer `integrations/installer/external-addin.ts` (Zotero's install.ts now uses it). `integrations/word-key-cite/` (task pane served by the local API at `/addins/word-key-cite/`, manifest sideloaded into Word's `wef/`) and `integrations/libreoffice-key-cite/` (`.oxt`, Python UNO, `unopkg add` while LibreOffice is closed), bundled through `extraResources` and `prepare-package.mjs`; `office.addin.{status,install,setup}` and palette entries. Pairing takes `addin: true` (read-only token: `office.citation.*`, `library.source.search`, `library.cite.items`, `library.cite.render`, `review.output.*` — the two `library.cite.*` reads are needed to format the citation). Neither add-in has run inside Word or LibreOffice (agents may not launch them): whether Word loads a sideloaded pane from `http://127.0.0.1` and the `.oxt`'s menu script addresses are the first manual checks. The add-ins as F7 places come with V1 (Word desktop, LibreOffice)
- [ ] V1 (Word desktop, LibreOffice)
- [ ] F8
- [ ] M1
- [ ] M2
- [ ] R18
- [ ] R19
- [ ] R20
