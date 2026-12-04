# Linked .bib files

JabRef's and BibDesk's library is a `.bib` file, so Key syncs with them both ways by reading
and rewriting that file (`src/bibsync.rs`). A workspace can link several files, each
optionally bound to a collection. While Key runs, the app asks the workspace's host every
15 seconds and on window focus (`store_bib_sync`, timer in `main/bib-sync.ts`); the host
answers at once unless something changed. Both apps notice a file changed under them and
offer to reload it.

## What is compared

State is kept beside the library in `bib-sync.sqlite`: the links, and for every entry of a
linked file its citation key, the source it became, and a base: the values the entry and
the source had after the last run. A run compares three things per entry and field: the
file now, Key now, and the base.

| Changed since the base | What happens |
| --- | --- |
| Only in the file | Key takes the file's value. |
| Only in Key | The file's field is rewritten (if “write changes back” is on). |
| In both, to the same value | Nothing. |
| In both, differently | Each side keeps its own; the run reports a conflict. |

The base holds the two sides apart (`f` as read from the entry, `k` as read from the
source), and each side is only ever compared with its own earlier value. The same data does
not read identically from a BibTeX entry and from a source (a `@string` macro, `title` plus
`subtitle`, `year` plus `month`), and this way such differences never look like edits.

A conflict stays listed in every later report until one side is edited again; that later
edit then goes across like any other. Tags are merged as sets instead: what either side
added or removed since the base is applied to the other, so tags never conflict.

Compared fields: title, short title, authors and editors, journal or book title and its
abbreviation, date, volume, issue, pages, edition, series, publisher, place, institution,
type (`type`), DOI, ISBN, ISSN, PMID, PMCID, arXiv id, URL, access date, abstract, language,
rights, note, and keywords (tags). Fields Key has no column for (`addendum`, `owner`,
`bdsk-file-1`, …) are kept on the source as `bibtex.*` properties and follow the file, one
way. The entry type, notes (`annote`) and files are read when an entry first comes in and
not compared afterwards.

Groups are merged as sets, like tags. JabRef keeps an entry's groups in its `groups` field
(the tree is in a `jabref-meta` block); BibDesk keeps its static groups, with their members'
keys, in a `BibDesk Static Groups` block. Each group is a collection in Key, made when Key
does not have it yet. An entry added to or removed from a group in the file joins or leaves
that collection in Key. An entry added to or removed from a JabRef group's collection in
Key gets or loses that group in its `groups` field. BibDesk's block is never rewritten, so
its groups only come in.

A field that is empty in the file and that Key filled on its own (a metadata lookup after
the import: abstract, ISSN, pages) is not written to the file. It is written once the
person edits that field by hand (the source's `editedFields`). A value the file already has
is rewritten whenever Key's differs from its base.

## File → Key

- **New entries** go through the normal import (`import::run`), so linked files (JabRef's
  and Mendeley's `file` field), notes and JabRef groups (as collections) come along, and the
  entry's key becomes the source's pinned citation key. An entry whose DOI, ISBN, PMID or
  arXiv id the library already has is linked to that source instead of being added again;
  neither side's values are changed at that point.
- **Changed fields** update the source.
- **Removed entries** move their source to Key's Trash. If the entry comes back, so does
  the source. Nothing is deleted for good. A file that suddenly has no entries at all
  while Key tracks several (a save in progress) trashes nothing; the link shows a message.
- **A renamed key**: an unknown key with the DOI (else the title) of an entry that just
  vanished is the same entry. The source stays, and its citation key follows if it was the
  old one.

## Key → file

Only with “write changes back” (`writeBack`, on by default).

- **Changed fields** are rewritten in place.
- **New sources**: with a bound collection, every source in it (and its sub-collections)
  that the file lacks is appended, under the source's citation key (with a suffix if the
  file already uses that key). Without a collection nothing is appended unless `addNew` is
  on, and then only sources added to the library after it was switched on.
- **Deleted sources**: an entry is removed only with `removeDeleted` (off by default), when
  its source is in the Trash or deleted. Otherwise the entry stays and the source is not
  brought back.

## How the file is rewritten

The file belongs to another app and often sits in git or Overleaf, so Key changes as little
as it can:

- The parser records where each entry, key and field value sits (`bibtex::parse_spans`).
  A changed value replaces exactly the bytes of the old value; everything else is copied:
  entry order, unknown fields, field order, `@string`, `@preamble`, `@comment` (JabRef's
  `jabref-meta` blocks, BibDesk's static groups), `bdsk-file-N` and `bdsk-url-N`, text
  between entries, and a byte-order mark.
- A new field goes after the entry's last one, laid out like it: its indent, its spacing
  around `=`, the `=` column when the entry aligns them (JabRef), and with or without a
  trailing comma (BibDesk ends entries `…}}`).
- The entry's own names are kept: `journaltitle` or `journal`, `date` or `year`/`month`,
  `location` or `address`, `langid` or `language`. A new field uses BibLaTeX names when the
  file is BibLaTeX (JabRef's `databaseType:biblatex`, or entries that use `journaltitle`,
  `date`, `@online`, …), else BibTeX names.
- Line endings (CRLF or LF) are kept. A UTF-8 file gets Unicode; a pure-ASCII or Latin-1
  file gets LaTeX escapes (`{\'e}`) and stays in its encoding.
- New entries are appended after the last entry, before any trailing `@comment` blocks.
- Before writing, the new text is parsed again: it must hold exactly the expected keys and
  no new errors, or nothing is written.
- The file is written through a temporary file and a rename, with its permissions kept. If
  the file changed on disk since the run read it, nothing is written: what Key took from
  the file is saved, and the run starts over on the new content (three times at most).
- Nothing is written when nothing changed, so the other app sees no spurious change.

## Cost

A look is two cheap checks: the file's modified time and size (its SHA-256 only if those
moved), and the library's fingerprint (`Store::library_fingerprint`). Only when one of them
differs from the last run is the file read and compared. A file saved less than a second
ago is left for the next look.

## Host commands

`crates/key-desktop-host/src/bib_sync_commands.rs`:

| Command | Arguments | Result |
| --- | --- | --- |
| `store_bib_links` | | `{ links }` |
| `store_bib_link` | `path`, `collectionId?`, `options?` | the link; runs the first sync. A `.bib` path that does not exist yet is created empty. |
| `store_bib_link_update` | `id`, `collectionId?` (null unbinds), `options?`, `paused?` | the link |
| `store_bib_unlink` | `id` | `{}`; sources stay in Key, the file is untouched |
| `store_bib_sync` | `id?`, `force?` | `{ ran, links: [{ id, report?, message? }] }` |

A link is `{ id, path, name, collectionId?, options, paused, exists, syncedAt?, checkedAt?,
message?, report? }`; options are `{ writeBack, addNew, removeDeleted }`; a report is
`{ added, updated, trashed, restored, written, conflictCount, conflicts: [{ title, what,
detail }] }`. `message` says why a link could not sync or could not write (file missing,
file kept changing, a character the file's encoding cannot hold).

## Limits

- Key does not add entries to BibDesk's static groups, and does not make new groups in the
  file: only groups already in JabRef's tree are written.
- An entry reached through `crossref` reads with its parent's fields; a change to an
  inherited field in Key is written into the child entry.
- Two entries with one key: only the first is synced.
- Changing a link's collection does not move sources that already came from the file.
- Not checked against the real apps: JabRef and BibDesk were not installed where this was
  built. The fixtures in `tests/fixtures` follow their file conventions.
