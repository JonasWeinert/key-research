# The EndNote library format, as Key reads it

Clarivate does not document the library format. What follows was collected from open-source
readers and public descriptions in November 2026, **without an EndNote install or a real
library to check against**. Each fact says where it comes from. "Assumed" means no source
states it; the reader is written to tolerate being wrong there, and
`KEY_ENDNOTE_REAL_LIBRARY=/path/My.enl cargo test -p key-endnote --release -- --ignored real_library --nocapture`
runs the importer over a real library and prints what it found.

## Sources

- **[cli]** TCMzhoutong/endnote-cli (Python; reads and writes `.enl` and `sdb.eni`; "fully
  tested" on EndNote 21 for Windows): `src/endnote_cli/core/{reader,models,writer}.py`, README
  section "Architecture". <https://github.com/TCMzhoutong/endnote-cli>
- **[cite]** XijlI/endnote-cite (TypeScript Obsidian plugin; reads a copy of the `.enl`;
  reference types "in EndNote 2025 order"): `src/endnote.ts`, `src/library.ts`.
  <https://github.com/XijlI/endnote-cite>
- **[mcp]** DOGGY-SAINT/ENL-Reader-MCP (Python): `server.py`.
  <https://github.com/DOGGY-SAINT/ENL-Reader-MCP>
- **[kwb]** KWB-R/kwb.endnote, `inst/extdata/read_sqlite_file.R` (2020, so EndNote X9): opens
  `Name.Data/sdb/sdb.eni` and `pdb.eni` with SQLite and reads `refs`.
  <https://github.com/KWB-R/kwb.endnote>
- **[pronom]** The National Archives, PRONOM fmt/1684 "EndNote Library 20" (and fmt/1682 for
  X–X9). <https://pronom.nationalarchives.gov.uk/fmt/1684>
- **[docs]** EndNote 2025 help, "Saving a Packaged Library".
  <https://docs.endnote.com/docs/endnote/2025/macos/v1/content/02library/saving_a_packaged_library.htm>

## Files

| Fact | Status |
| --- | --- |
| A library is `Name.enl` with a folder `Name.Data` beside it. | Confirmed [docs], [cli] |
| On macOS a library can be a package `Name.enlp` holding the `.enl` and the `.Data` folder. | Confirmed [docs] |
| `Name.Data/sdb/sdb.eni` is a SQLite database with a `refs` table. | Confirmed [kwb] (X9), [cli] (21) |
| Since EndNote 20 the `.enl` itself is a SQLite database too, with the same schema as `sdb.eni`; EndNote reads `sdb.eni` while it runs and keeps both. Before 20 the `.enl` was another format. | Confirmed [pronom], [cli] |
| The `.enl`'s first page contains the text `enl_refs`. | Confirmed [pronom]. Whether that is a table name is **assumed**: Key reads `refs` and falls back to `enl_refs`. |
| Attached files are under `Name.Data/PDF/<folder>/<file>`. | Confirmed [cli], [mcp] |
| EndNote locks the files while it runs. | Confirmed [cli], [mcp] (for writing). Whether a plain copy of an open `sdb.eni` always succeeds on macOS is **not verified**. |
| Which journal mode EndNote uses (rollback journal or write-ahead log). | **Unknown.** Key copies `-journal` and `-wal` when present and counts both in the change stamp. |
| Inside a `.enlp`, the `.enl` and `.Data` share a stem that may differ from the package's. | **Assumed**: Key takes the first `.enl` inside and the `.Data` matching it, else any `.Data`. |

Key reads `sdb.eni` (all versions from X9 have it, and it is the one EndNote keeps current
while open) and falls back to a SQLite `.enl` when `sdb.eni` is missing.

## `refs`: one row per record

Confirmed by [cli] (full column list) and [cite] (the columns it selects):

`id`, `trash_state`, `text_styles`, `reference_type`, `author`, `year`, `title`, `pages`,
`secondary_title`, `volume`, `number`, `number_of_volumes`, `secondary_author`,
`place_published`, `publisher`, `subsidiary_author`, `edition`, `keywords`, `type_of_work`,
`date`, `abstract`, `label`, `url`, `tertiary_title`, `tertiary_author`, `notes`, `isbn`,
`custom_1`…`custom_7`, `alternate_title`, `accession_number`, `call_number`, `short_title`,
`section`, `original_publication`, `reprint_edition`, `reviewed_item`, `author_address`,
`caption`, `electronic_resource_number`, `translated_author`, `translated_title`,
`name_of_database`, `database_provider`, `research_notes`, `language`, `access_date`,
`last_modified_date`, `record_properties`, `added_to_library`, `record_last_updated`,
`reserved3`, `fulltext_downloads`, `read_status`, `rating`, `reserved7`…`reserved10`.

| Fact | Status |
| --- | --- |
| `id` is the record number; `trash_state` other than 0 means the record is in EndNote's trash. | Confirmed [cli], [cite] |
| `author`, `keywords` and other many-valued fields separate values with a carriage return. | Confirmed [cli], [cite] |
| Names are "Family, Given"; [cite] strips a trailing comma. | Confirmed [cite]. That a trailing comma marks an organisation is EndNote's documented typing rule, **assumed** to be stored as typed. |
| `electronic_resource_number` is the DOI, `secondary_title` the journal, `secondary_author` the editor, `number` the issue. | Confirmed [cli], [cite] |
| `added_to_library` and `record_last_updated` are Unix seconds. | Confirmed [cli] |
| `read_status` is "1" for read, "0" for unread. | Confirmed [cli] |
| `isbn` holds the ISSN for articles. | Confirmed [cli] (alias `issn` → `isbn`). Key tells them apart by length. |
| The table has triggers and indexes that call functions and collations only EndNote has (`EN_MAKE_SORT_KEY`, `ENCIN_…`). | Confirmed [cli]. Key therefore only runs `SELECT *` with no `ORDER BY` or `WHERE`; that such a scan never touches those collations is how SQLite works, but **not verified** on a real library. |
| A record number is never reused within a library. | **Assumed.** Key also keeps `added_to_library` per record to recognise a different library. |
| PubMed imports keep the PMID in `accession_number` (with `database_provider` "NLM") and the PMCID in `custom_2`. | **Assumed** from EndNote's PubMed import filter; applied only when the values look the part. |
| Which generic field holds what per reference type (a book's `secondary_title` is its series, a thesis's `publisher` the university, a book's `secondary_author` the series editor). | **Assumed** from EndNote's reference-type table as shown in its UI and RIS mapping. |

Key reads the columns by name from whatever the table has, so missing or extra columns do no
harm; unknown ones become properties.

### `reference_type`

A number. [cite] gives the list Key uses (EndNote 2025 order, and says EndNote's own
`%APPDATA%\EndNote\RefTypeTable.xml` carries the live table as `<RefType id="…" name="…">`):

0 Journal Article, 1 Book, 2 Thesis, 3 Conference Proceedings, 4 Personal Communication,
5 Newspaper Article, 6 Computer Program, 7 Book Section, 8 Magazine Article, 9 Edited Book,
10 Report, 11 Map, 12 Audiovisual Material, 13 Artwork, 15 Patent, 16 Web Page, 17 Bill,
18 Case, 19 Hearing, 20 Manuscript, 21 Film or Broadcast, 22 Statute, 25 Figure, 26 Chart or
Table, 27 Equation, 28 Electronic Article, 29 Electronic Book, 30 Online Database, 31 Generic,
32 Government Document, 33 Conference Paper, 34 Online Multimedia, 35 Classical Work, 36 Legal
Rule or Regulation, 37 Unpublished Work, 42 Aggregated Database, 43 Blog, 44 Catalog,
45 Pamphlet, 46 Serial, 47 Standard, 48 Dataset, 49 Electronic Book Section, 50 Music,
51 Podcast, 52 Press Release, 53 Interview, 54 Discussion Forum, 55 Social Media,
56 Television Episode, 57 Multimedia Application.

**The sources disagree here.** [cli] agrees on 0 and 1 but names 2 Book Section, 3 Conference
Proceedings, 4 Conference Paper, 29 Electronic Article, 31 Thesis, 36 Online Database,
47 Preprint. [cite]'s list is complete and matches the order of EndNote's reference-type
preferences, so Key follows it, but **this is the first thing to check against a real
library** (the ignored test prints the types it produced). Numbers 38–41 ("Unused" in
[cite]; Ancient Text, Dictionary, Encyclopedia and Grant in older versions) map to a plain
document. The macOS location of `RefTypeTable.xml`
(`~/Library/Application Support/EndNote/`) is **assumed**; when the file is there it wins.

## `file_res`: attached files

`refs_id`, `file_path`, `file_type`, `file_pos`. Confirmed [cli], [mcp].

| Fact | Status |
| --- | --- |
| `file_path` is relative to `Name.Data/PDF`, as `<folder>/<file name>`; `file_pos` orders a record's files from 0. | Confirmed [cli] |
| Some libraries store it as `internal-pdf://<folder>/<file name>`. | Confirmed [mcp] (it strips the prefix) |
| Absolute paths and `file://` links for files attached by reference. | **Assumed**; handled if they occur. |
| The stored name is not percent-encoded. | **Assumed**; Key tries the decoded name when the plain one is not a file. |

Key links the first PDF, else the first file, where it is.

## `groups` and group sets

`groups(group_id, spec, members)`. Confirmed [cli], [cite].

| Fact | Status |
| --- | --- |
| `spec` is XML (text or blob) with `<id>` (a UUID) and `<name>`. | Confirmed [cli], [cite] |
| `members` is a blob: 4 header bytes, a little-endian 32-bit count, then that many little-endian 32-bit record numbers. | Confirmed [cite]; consistent with [cli], which sees a header word of 0x02000000 |
| Group sets are rows of `misc` with `code = 17`; `value` is XML with `<id>`, `<name>` and one `<member>` per group UUID. `misc` `code = 4` is a stale older form. | Confirmed [cli] |
| Smart groups are in `groups` too. | Stated by [cite]. Whether they carry members is **unknown**; if not, they arrive as empty collections. |
| "Groups from groups" and their storage. | **Unknown**; not read. |

## Colour tags

`tag_groups(group_id, spec)` with `<name>` and a `COLOR;<hex>` rule; `tag_members` is an FTS5
table whose `rowid` is the record number and whose `tag_ids` is a space-separated list of
tag ids in lowercase hex. Confirmed [cli]. Key adds the tag names to a record's tags, and
leaves them out if the table cannot be read (an FTS5 table with a tokenizer only EndNote has
would fail; **not verified**).

## Not read

`pdb.eni` (the PDF text index, [kwb]), `text_styles` (bold and italic runs inside fields),
`record_properties`, term lists, figures, and annotations made in EndNote's PDF viewer (they
are stored in the PDF files themselves, **assumed**).
