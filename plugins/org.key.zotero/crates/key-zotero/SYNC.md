# Zotero sync

Key imports a Zotero library once by default. **Keep in sync** (in the Zotero sheet, or
Settings → Libraries → Zotero) follows Zotero through the Key Sync plugin
(`integrations/zotero-key-sync`, `src/plugin.rs`): the plugin journals every change, Key asks
every 15 seconds (and on window focus) for the changes since the last one it applied, fetches
the items they touch into a mirror in `zotero-sync.sqlite`, and runs the merge below over it.
Both modes take a scope: everything, chosen collections or chosen papers. A synced item that
leaves the scope is unlinked (kept in Key, no longer updated); every 30 minutes the mirror is
compared with Zotero's item list for anything the journal missed.

The older sync that re-reads `zotero.sqlite` (described next) still runs for libraries that
turned it on before, and stands aside once a plugin sync is set up.

## How it reads Zotero

Key reads a private copy of `zotero.sqlite` (and its rollback journal, when present), the
same way the one-time import does. It never opens the original for writing.

While sync is on, the app asks the Zotero library's host every 30 seconds whether
`zotero.sqlite` changed (modified time and size). Only if it changed, and has been still for
4 seconds, is the library copied and compared. A full pass over a library of 4,400 items and
3,400 notes takes about half a second when nothing changed; the first import about 5 seconds.

### Options considered

| Option | Direction | Needs | Why not (or why) |
| --- | --- | --- | --- |
| **Reading `zotero.sqlite`** (chosen) | Zotero → Key | Nothing | Works whether Zotero is running or not, offline, with no setup; sees exactly what Zotero stores locally, including file paths and annotations; one code path with the import. |
| Zotero 7 local API (`localhost:23119/api/`) | Zotero → Key | Zotero running, “Allow other applications to communicate with Zotero” enabled | Read-only like the database, but only while Zotero runs and only after the user enables it; no deletion log, so deletions still need a full comparison. |
| Zotero web API | Both ways | Zotero account, API key, network, Zotero sync on | The only route to writing back, but sees only what has been synced to zotero.org, not local file paths; writing to a user's cloud library from another app risks their data and needs version-conflict handling on both sides. |
| Companion Zotero plugin (now used for sync) | Both ways, live | Installing a plugin (Zotero 7–9) | Live, with a change journal (no full comparisons), deletions and moves recorded as they happen; the one-time import still needs nothing. Writes go through Zotero's own item API, so they work offline and without a Zotero account. |

Reading the database is the most robust choice for Zotero → Key. Key → Zotero goes through
the plugin (next section) or the Web API (the section after it). The person picks one.

## The Zotero Web API route

The other way to keep a library in sync: through zotero.org (API v3), for people who do not
want the plugin or whose library lives mostly online (`webapi.rs`).

- **One route at a time.** Settings → Zotero and the Zotero sheet ask which: the Key Sync
  plugin or the Zotero Web API. Turning one on turns the other off (`webapi::stand_aside`,
  `plugin::stand_aside`). The Zotero key → source map (`tracked`) is shared, so switching
  routes adds nothing twice: each item is matched to the source it already came in as.
- **The API key** is kept by the app in the Keychain (Settings → Services, service
  `zotero`). The app hands it to the store host, which keeps it in memory only. Key never
  writes it to disk itself and never shows it to a window.
- **Library.** The key's own library or one of its groups (`library.zotero.webApi.probe`
  lists them, with whether the key may write to each).
- **Incremental.** Each sync asks for what changed since the last library version
  (`?since=`, `If-Modified-Since-Version`; 304 means nothing changed), then fetches those
  items 50 at a time, the collections the same way, and `deleted?since=` for deletions.
  Items are kept flat (`web_items`) and put together like the plugin's records (attachments
  with their metadata, notes, annotations), so the same merge runs over both routes.
- **Writes** are `PATCH`es with `If-Unmodified-Since-Version`. 412 means Zotero changed the
  item first: the next sync reads it and merges again. Only the fields that changed are sent.
- **Rate limits.** `Backoff` and `Retry-After` (429, 503) are respected: a short wait is
  waited out and retried, a long one is recorded and the next run waits for it.
- **Conflicts** (a value changed on both sides) are reported to the kernel's one list
  (`kernel.sync.conflicts`), where they are settled: take Zotero's value, keep Key's, or
  dismiss. The choice is applied by the next sync (`library.zotero.resolveConflicts`).
- Checked against a mock zotero.org in `webapi_tests.rs`, not against a real account.

## Sending changes back (Key → Zotero)

Off by default: **Send changes back to Zotero** in Settings → Zotero (`Configure.write_back`,
stored as `ImportOptions.write_back`). It needs Key Sync 1.1.0 or later, whose handshake says
`write: true`, and “Let Key change items in this library” left on in Zotero → Settings → Key
Sync. `Status.write_back` says which of these holds (`on`, `plugin`, `read-only`).

What is sent, for items both apps have: fields (`write.rs` lists them with Zotero's names),
creators, tags, and filing in collections that came from Zotero. Not sent: notes, files,
annotations, item types, new items, deletions, and collections themselves.

How a change is found (`sync.rs`, `merge`): the same three-way comparison as above. A value
that differs from its base in Key while Zotero still has the base's value was changed in Key
alone, so the run sends it (`Pusher`, one `POST write` per item) and, once Zotero has saved
it, records it as Zotero's value too. A value changed on both sides is not sent: each app
keeps its own and the conflict is listed.

- The user chooses what is sent (`write_back_all`, “What to send” in Settings). By
  default only what they edited by hand: a field or the creators go back once the source
  lists them in `editedFields`, which Key's own writers never overwrite; tags, filing and
  properties are the user's own in any case. With “Everything that changes in Key”, values
  Key looked up or filled in on its own are sent as well.
- Only edits made after the switch was turned on are sent. Each base carries the time
  writing was turned on (`w`); the first run after that rewrites every base without sending
  anything, so older differences stay as they are.
- A run starts when Zotero changed (as before) or when Key did: `key_stamp` digests the
  last-change times and filing of the sources from Zotero. Bases also keep the source's
  last-change time (`u`), so a run only looks closely at sources edited since.
- Every write carries the item's stamp as Key last read it. If Zotero changed the item
  meanwhile the plugin saves nothing (`stale`); the value keeps its old base and the next
  run, which first merges Zotero's change, decides again. The same happens when Zotero
  stops answering mid-run.
- A value Zotero has no field for on that item type (a DOI on a book) is reported once and
  stays in Key only. The plugin picks the field: the first of Key's candidates the type
  has, also through Zotero's base fields.
- Creators Zotero already had go back exactly as they were (role and one- or two-field
  name), since Key reads several roles as “author”.

## How changes are merged

`zotero-sync.sqlite`, beside the library's own database, keeps for every Zotero item, note
and collection the Key id it became and the values Zotero and Key had after the last run.
Each run compares Zotero now, Key now and that base:

- **Fields, creators, properties, collection names and places**: changed only in Zotero →
  applied; changed only in Key → kept; changed in both → Key's value is kept and the
  conflict is listed in Settings.
- **Tags and collection membership** are merged as sets: Zotero's additions and removals are
  applied, Key's own additions stay.
- **Notes** (HTML converted to Markdown): unedited in Key → updated; edited in both → Key's
  note stays and Zotero's version is saved beside it as “… (Zotero version)”.
- **Deleted in Zotero** (or in Zotero's trash): items go to Key's trash (and come back if
  restored in Zotero); notes are deleted only if unedited in Key; collections only once
  empty.
- **Deleted in Key**: never brought back.
- **Moved** items and notes follow Zotero (collection membership, note parent).

Sources imported before bases were kept are recognised: the first importer wrote them all
with one timestamp, so a source with a later change was edited in Key and keeps its values.
Notes it wrote as plain text are converted to Markdown when they are unchanged.
