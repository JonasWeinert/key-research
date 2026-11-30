# EndNote sync

EndNote has no local API and no plugin interface, so Key follows a library by reading its
database file. An import brings a library (or chosen groups) across once. **Keep in sync**
repeats the same pass whenever the file changes. It is one-way: nothing is ever written to
the EndNote library.

## How it reads EndNote

Key copies `Name.Data/sdb/sdb.eni` (with its rollback journal or write-ahead log, when
present) to a temporary folder and reads the copy. `FORMAT.md` lists what is known about the
file and how sure each fact is.

While sync is on, the app asks every workspace that has imported from EndNote
(`.key/endnote-sync.sqlite` exists) every 30 seconds, and when a window gets focus
(`main/endnote-sync.ts` → `store_endnote_sync`). The host compares the database's modified
time and size with the last run's. Only if they differ, and the file has been still for 4
seconds, is the library copied and merged. A library that cannot be read (its disk is away)
changes nothing in Key; the status says why. A library that suddenly reads as empty moves
nothing to the trash.

### Options considered

| Option | Why not (or why) |
| --- | --- |
| **Reading the database file** (chosen) | Needs nothing from the user, works whether EndNote runs or not, sees file paths and groups. The format is undocumented, so `FORMAT.md` tracks what is verified. |
| EndNote XML or RIS export | Documented, but the user has to export by hand each time; no deletions, no groups. Key's file import already reads these. |
| EndNote Web (sync service) | Needs the user's Clarivate account; no public API for it. |
| Cite While You Write / the Word add-in's interface | Windows COM and AppleEvents meant for word processors: only while EndNote runs, searches rather than lists, no groups. |

## What comes across

- **Records** become sources: type, title, creators (authors, editors, series editors,
  translators), year and date, journal or book, volume, issue, pages, publisher, place, DOI,
  ISBN or ISSN, PMID, URL, abstract, language. Fields without a place in Key (label, call
  number, custom fields, …) become properties with readable names.
- **Keywords and colour tags** become tags.
- **Notes and Research Notes** become two notes on the source.
- **Attached files**: the first PDF (else the first file) is linked where EndNote keeps it,
  under `Name.Data/PDF`. Nothing is copied.
- **Groups** become collections, inside a collection for their group set.
- A record whose DOI, PMID or ISBN matches a source the workspace already had (one that
  came from no importer) joins that source and only fills what it lacks.

## Which library, which record

EndNote numbers records per library, so a number alone does not identify a record. Key gives
each library it has imported an id of its own (kept in `endnote-sync.sqlite`), and a
source's origin key is `<library id>:<record number>`. The library is recognised by the
record numbers Key took from it and the times those records were added, so it stays the
same library after it is moved or renamed, and a different library put at the same path is
treated as a new one (its records are added; the old ones are left alone).

## How changes are merged

`endnote-sync.sqlite`, beside the workspace's own database, keeps for every record, note
and group the Key id it became and the values EndNote and Key had after the last run. Each
run compares EndNote now, Key now and that base:

- **Fields, creators, properties, collection names and places**: changed only in EndNote →
  applied; changed only in Key → kept; changed in both → Key's value is kept and the
  conflict is listed.
- **Tags and collection membership** are merged as sets: EndNote's additions and removals
  are applied, Key's own additions stay.
- **Notes**: unedited in Key → updated; edited in both → Key's note stays and EndNote's
  text is saved beside it as "… (EndNote version)".
- **Deleted in EndNote** (or in its trash), in a sync only: sources go to Key's trash, and
  come back if the record is restored; notes are deleted only if unedited in Key; collections
  only once empty. An import never trashes or deletes.
- **Deleted in Key**: never brought back.
- A source without a base (it joined an existing source, or the state file was lost) keeps
  Key's values; EndNote only fills the gaps.

## Commands

`store_endnote_libraries`, `store_endnote_preview`, `store_endnote_import`,
`store_endnote_configure`, `store_endnote_status`, `store_endnote_sync`,
`store_endnote_progress` (`crates/key-desktop-host/src/endnote_commands.rs`). An import
remembers the library and its options but leaves sync off; `store_endnote_configure` with
`enabled: true` turns it on, with `remove: true` forgets the library (what came from it stays).
