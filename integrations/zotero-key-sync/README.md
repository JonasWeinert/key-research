# Key Sync for Zotero

A Zotero plugin that keeps Key in step with a Zotero library, instead of a one-time import.
It targets Zotero 7 to 10 (reading tested on Zotero 9.0.6, loading and the handshake on 10.0.10). It reads from Zotero, and from
1.1.0 also writes the changes Key sends when the user turns on **Send changes back to Zotero**
in Key: fields, creators, tags and collection filing of existing items. **Let Key change items
in this library** in Zotero → Settings → Key Sync switches that off on Zotero's side. The write
path uses Zotero's item API (`setField`, `setCreators`, `addTag`, `removeTag`,
`addToCollection`, `removeFromCollection`, `Zotero.ItemFields.getFieldIDFromTypeAndBase`),
read against Zotero's source on its main branch. It is covered by the protocol tests and
Key's in-memory plugin, not yet by a run inside Zotero.

## Install

In Key: **Add → Import from Zotero…**, choose **Keep in sync**, then **Install in Zotero**.
Key copies its bundled `key-sync.xpi` into Zotero's default profile
(`~/Library/Application Support/Zotero/Profiles/<profile>/extensions/key-sync@key.dev.xpi`) and,
while Zotero is closed, prepares `prefs.js` so Zotero loads it at its next start: it removes
`extensions.lastAppBuildId` (so Zotero rescans its extensions; Zotero writes it back) and clears
the profile bit of `extensions.autoDisableScopes` (so the plugin is not added switched off). The
plugin restores `autoDisableScopes` the first time it starts. If Zotero is running, Key offers
**Restart Zotero** (a normal quit, so Zotero can ask to save) and applies the edit in between.
Key then finds the pairing code in `prefs.js` on its own.

By hand: build with `node integrations/zotero-key-sync/build.mjs` (→ `dist/key-sync.xpi`; Key's
sheet also has **Show plugin file**), then in Zotero **Tools → Plugins** drag the file onto the
window. If Key cannot find the pairing code (a custom profile), copy it from
**Zotero → Settings → Key Sync**.

`updates.json` is the plugin's update feed (`update_url`); it lists no updates because new
versions come with Key, whose sheet offers **Update in Zotero** when its copy is newer.

## How it works

- A `Zotero.Notifier` observer records every change to items, notes, attachments, annotations,
  tags, collections and collection membership in a change journal, as the top-level item (or
  collection) that changed. Each change gets the next sequence number; only the latest change
  per object is kept. The journal is saved to `<Zotero data dir>/key-sync/journal.json`, so
  nothing is lost while Key is closed. On start-up the plugin records items modified since the
  journal was last saved, which covers changes made while it was disabled.
- Key polls the plugin on Zotero's local connector server (`127.0.0.1:23119`, the
  `httpServer.port` pref) every 15 seconds while it runs, when its window gets focus, and backs off
  when Zotero is not running. It asks only for changes since the last sequence number it applied,
  then fetches those items and merges them with the same rules as the one-time import (edits made
  in Key are kept; items deleted in Zotero go to Key's trash; Key's own notes are never deleted).
- Zotero's server only listens on the loopback interface and rejects other Host headers;
  every endpoint but the handshake requires the pairing code.

## Protocol (`/key-sync/…`, protocol 1)

All bodies are JSON. Send `Authorization: Bearer <pairing code>`.

| Endpoint | |
| --- | --- |
| `GET handshake` | `{name, protocol, version, zotero, paired}`; when paired also `epoch`, `seq`, `defaultLibraryID`, `libraries`. Works without the code, so Key can tell "plugin missing" from "not paired". |
| `GET collections?libraryID=` | `{collections: [{key, name, parentKey}]}` |
| `POST items` `{libraryID, scope, offset, limit}` | A page of top-level items in scope (`{type: "all"}`, `{type: "collections", collections: [keys]}`, `{type: "items", items: [keys]}`): `{items, total, next, seq, epoch}` |
| `POST items` `{libraryID, scope, keysOnly: true}` | Only the keys in scope: `{keys, total}`. |
| `POST items` `{libraryID, keys}` | Those items (a child key returns its top-level item); `missing` lists keys that no longer exist. |
| `GET changes?since=&epoch=&libraryID=` | `{epoch, seq, floor, more, resyncRequired, changes: [{seq, kind, op, key, libraryID}]}`. `kind` is `item`, `collection`, `library` (refetch it all) or `ping`; `op` is `upsert` or `delete`. `resyncRequired` when the journal cannot answer (another epoch, dropped entries, or a lost save). |
| `GET versions?libraryID=` | Every top-level item's key, version, modification date and whether it is in the trash, for a full reconcile. |
| `POST write` `{libraryID, items: [write]}` | Changes existing items (at most 100 per request). A write is `{key, stamp, fields: [{id, names, value}], creators?, addTags, removeTags, addCollections, removeCollections}`: each field goes to the first of `names` the item's type has (an empty `value` clears it), `creators` replaces the list. Nothing is saved unless the item's stamp still equals `stamp`. Answers `{results: [{key, ok, error, skipped}], items}`: `error` is `stale`, `missing`, `trashed`, `read-only` or `unsupported`; `skipped` lists the `id`s of fields the type lacks; `items` are the written items as they are now. 403 when writing is switched off; the handshake's `write` says so beforehand. |
| `POST ping` | Asks Key to sync at its next check. |

An item record has `key, itemType, dateAdded, dateModified, deleted, fields, creators, tags,
collections, attachments [{key, contentType, linkMode, path, annotations}], notes [{key, title,
html}]`; a standalone note has `note`, a standalone file `attachment`.

`src/key-sync-core.js` (journal and protocol) does not depend on Zotero: Key's mock server
(`apps/key-office/apps/key/scripts/mock-zotero-plugin.cjs`) runs the same file over an in-memory
library, and `node --test integrations/zotero-key-sync/test` covers it.

## Trying it in a throwaway Zotero

Never point a test at your real profile. Start Zotero with a temporary profile and data
directory, and the plugin linked unpacked:

```sh
P=$(mktemp -d)
mkdir -p $P/profile/extensions $P/data
printf %s "$PWD/integrations/zotero-key-sync/src" > "$P/profile/extensions/key-sync@key.dev"
cat > $P/profile/user.js <<EOF
user_pref("extensions.autoDisableScopes", 0);
user_pref("extensions.zotero.httpServer.port", 23139);
user_pref("extensions.zotero.dataDir", "$P/data");
user_pref("extensions.zotero.useDataDir", true);
EOF
/Applications/Zotero.app/Contents/MacOS/zotero -profile $P/profile -datadir $P/data -no-remote
curl http://127.0.0.1:23139/key-sync/handshake
```
