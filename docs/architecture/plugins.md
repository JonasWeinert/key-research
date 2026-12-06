# Key's plugin architecture

Status: proposal for review (2026-11-30). Nothing is migrated yet. The contract is sketched
as compiling code in [`crates/key-plugin-api`](../../crates/key-plugin-api) and
[`plugin-interfaces/`](plugin-interfaces) (TS types, WIT, JSON Schema and example manifests).

**Sources.** Every decision cites one of these. **[Q1]–[Q15]** are the user's answers of
2026-11-30 to this document's open questions, recorded in
[§13](#13-decisions-on-the-open-questions).

| Tag | Source |
|---|---|
| **[Q#]** | The user's answers to the open questions ([§13](#13-decisions-on-the-open-questions)). Binding. |
| **[U]** | The user's decisions of 2026-11-30 (memory `plugin-architecture-decisions.md`). Binding. |
| **[DSH]** | DeepSeek Harness: [architecture.md](https://github.com/deepseek-ai/deepseek-harness/blob/main/docs/architecture.md), [cordis-primer.md](https://github.com/deepseek-ai/deepseek-harness/blob/main/docs/cordis-primer.md), [capability-seams.md](https://github.com/deepseek-ai/deepseek-harness/blob/main/docs/capability-seams.md), [event-producer-consumer.md](https://github.com/deepseek-ai/deepseek-harness/blob/main/docs/event-producer-consumer.md) (MIT) |
| **[Cordis]** | [cordiverse/cordis](https://github.com/cordiverse/cordis) (MIT): services, `inject`, `ctx.effect()` disposers, dispatch modes `emit`/`waterfall`/`parallel`/`serial`/`bail` |
| **[VSC]** | VS Code: [activation events](https://code.visualstudio.com/api/references/activation-events), [contribution points](https://code.visualstudio.com/api/references/contribution-points), [when-clauses](https://code.visualstudio.com/api/references/when-clause-contexts), [extension host](https://code.visualstudio.com/api/advanced-topics/extension-host), [webviews](https://code.visualstudio.com/api/extension-guides/webview) |
| **[Ray]** | Raycast: [how extensions work](https://www.raycast.com/blog/how-raycast-api-extensions-work), [API reference](https://developers.raycast.com): React with a custom reconciler in a separate worker, serialised to a native UI tree |
| **[CM]** | [Wasmtime](https://github.com/bytecodealliance/wasmtime) and the [component model / WIT](https://component-model.bytecodealliance.org/design/wit.html); [WASI](https://github.com/WebAssembly/WASI): 0.2 stable, 0.3 the current preview with native `future`/`stream` |
| **[Ext]** | [Extism](https://github.com/extism/extism) (BSD-3-Clause): PDKs over core modules and byte-buffer host functions |
| **[Obs]** | Obsidian: [core plugins](https://help.obsidian.md/Plugins/Core+plugins) (toggle list), [plugin security / restricted mode](https://help.obsidian.md/Extending+Obsidian/Plugin+security) |
| **[MV3]** | Chrome Web Store: [remotely hosted code](https://developer.chrome.com/docs/extensions/develop/migrate/remote-hosted-code) is not allowed in MV3 |
| **[B1] [B2] [C] [UIS]** | `docs/program/b1-actions.md`; `b2-api.md` and `c-key-agent.md` (on their branches); `docs/design/ui-standards.md` (wave/ui-standards) |
| **[Key]** | Existing code, cited by path |

---

## 1. Goals and layers

### Goals

| Goal | From |
|---|---|
| Third parties can extend nearly everything, safely, in a future signed app | [U] |
| No duplicated logic: one action register, one component kit, one scheduler | [U], [B1] |
| Any provider can be replaced and almost any logic intercepted, except sealed seams | [U] |
| Kernel and shell are always on; everything above can be switched off | [U], [Obs] |
| Plugins cost nothing until used: on-demand activation, idle unload | [U], [VSC] activation events |
| Core logic stays in Rust; Electron/Node keeps UI, windows, API keys and browser glue | memory `core-logic-in-rust` |

### Layers

| Layer | Always on | Replaceable | Who writes it | Runtime |
|---|---|---|---|---|
| **Kernel** | yes | sealed parts never; open seams by provider | Key | Rust authority (`key-kernel`) + TS context in main [U] |
| **Shell** | yes | no; it is restyled by themes and filled by contributions | Key | Electron main + renderer, design system |
| **Core plugins** | on by default, can be switched off | yes, through their seams [U] | Key (`org.key.*`, `layer: core`) | Rust compiled in + native React UI |
| **App plugins** | on by default, can be switched off | yes | Key (`org.key.*`, `layer: app`) | same |
| **User plugins** | off until installed | — | anyone (`layer: user`) | WASM, sandboxed JS worker, webview, declarative |

**Dependency direction.** `user → app → core → shell → kernel`. A layer may use the public API of
the layers below it, and plugins reach *each other* only through seams and actions, never by
importing internals ([DSH]: "consumers find services via key instead of importing a concrete
implementation"). The kernel imports nothing above it; the shell imports no plugin. Enforced by
the layer lint ([§11](#11-migration-plan-after-b1), step M3).

```text
user plugins ─┐
app plugins ──┼─▶ seams + actions ─▶ core plugins ─▶ shell (contribution points, kit) ─▶ kernel
              └──────────────────────────────────────────────────────────────────────────▲
```

### Every current area, mapped

`†` marks an area the original decisions did not name; the assignment shown was accepted [Q2].

| Area | Today | Layer | Plugin id |
|---|---|---|---|
| Main process entry | `main/index.ts`: the app's start (single instance, error handlers, quitting) and the kernel's services (kernel process, scheduler bridge, plugin data, native OS services, workspace registry, action catalogue, plugin runtimes, settings store), handed to the shell's entry as a typed object (`main/kernel-services.ts`); it finds the shell's entry by the bundler's glob, as it finds app plugins, and imports none of the shell's modules | kernel | — |
| Action catalogue | `crates/key-actions`, `main/actions*.ts`, `renderer/actions*.ts`, `shared/actions*.ts` | kernel | action register |
| Scheduling | `key-store/src/priority.rs`, `key-desktop-host/src/priority.rs`, `main/rust-bridge.ts` queue, `main/viewer-residency.ts`, `power-state.ts` | kernel | `kernel.scheduler` (sealed) |
| Store engine, migrations, journal, undo | `key-store` (`journal.rs`, `changes.rs`, `migrations/`) | kernel | `kernel.store.integrity` (sealed) |
| File storage and handles | `key-files`, `main/file-transport.ts`, `document-files.ts` | kernel | `files` service |
| Settings storage | `main/app-settings.ts`, `library.settings.*` | kernel | `kernel.settings.storage` |
| Secrets and the Keychain | `main/secrets.ts` (`safeStorage`), `main/services/` | kernel (Rust) [Q12] | `kernel.secrets` (sealed) |
| Native OS interfaces | `main/share.ts`, `app-notices.ts`, `file-open-in.ts`, dialog and drag calls in main | kernel (Rust) [Q12] | `os.*` seams ([§2.11](#211-native-os-services)) |
| Host supervision | `main/rust-bridge.ts`, `main/workspaces.ts`, `office-host.ts` | kernel (TS context) | plugin manager |
| Events | `main/actions-events.ts`, `key-desktop-host/src/events.rs` | kernel | event bus |
| Safe HTTP | `key-safe-http` | kernel | `net` (permissioned fetch) |
| On-device model store (lead, phase 2b) | `key-models`, the host's `models_commands.rs`, `models-ui.tsx`, `model-progress.tsx` | kernel | `models` service (`models.*`; downloads scheduled on the ledger) |
| Window, tabs, panes, groups | `App.tsx`, `tab-strip.tsx`, `main/shell-main.ts` (main's windows, tabs, menus, launcher, browser, status items and IPC, started on the kernel's services; it answers the kernel's few questions, such as the open windows, through `ShellHooks`), `main/actions-shell*.ts`, `tab-switcher.ts` | shell | — |
| Commands, palette, keybindings, Vim core | `renderer/commands/`, `Palette.tsx`, `renderer/vim/` | shell | — |
| Menus (native and context) | `main/command-menu.ts`, `item-ui.tsx`, `database-edit-menu.ts` | shell | — |
| Component kit, tokens | `packages/design-system`, `renderer/native.css` [UIS] | shell | — |
| Settings window, onboarding, launcher, status bar, Quick Look | `Settings.tsx`, `Onboarding.tsx`, `launcher/`, `status-bar.tsx`, `quick-look.tsx` | shell | — |
| Share popover | `renderer/share/` | shell | owns the `share.targets` seam; the share sheet itself is `os.share` |
| Browser add-on shell | `extensions/key-browser` (declarative contributions only, no remote code) | shell [U] | — |
| Browser bridge (the paired local connection and its protocol, the review outbox it carries) | `plugins/org.key.browser-bridge` | app (lead, phase 2b) | `org.key.browser-bridge` |
| Spelling † | `main/spelling.ts`, `renderer/spelling/` | shell | text service |
| PDF | `key-pdf-*`, `key-pdfium`, `PdfReader.tsx`, `reader-*`, `find-pdf*` | core | `org.key.pdf` |
| Citation rendering | `plugins/org.key.citations` (package: `crates/key-cite`, `crates/key-biblio`, `crates/key-citations`, `ui/`, `main/`) | core | `org.key.citations` (provides `org.key.citations.copy`, `.export`, `.works`, `.finder`, `.keys`) |
| Office: DOCX/PPTX editing, slide shows and citation insertion | `plugins/org.key.office` (package: `crates/key-office` with the key-office-host process, `ui/` with `docx-ui`, `pptx-ui`, `office-kit` and `show/`, `main/`: `office-host.ts`, `office-actions.ts`, `document-files.ts`, `slide-show.ts`); document kinds (the kernel's `shared/document-kinds.ts`, the shell's `renderer/open-file.ts`), the citation model (the shell's) and printing a PDF (the kernel's) stay outside | core | `org.key.office` (provides `org.key.office.main`, `.editors`, `.documents`, `.citations`; asks `org.key.shell.documents`, `org.key.notes.editing`, `org.key.library.works`, `org.key.library.sourceMove`, the citations' seams) |
| Databases, properties, formulas | `key-store/src/databases`, `Database*.tsx`, `formula*`, `Property*.tsx` | core | `org.key.databases` |
| Notes | `plugins/org.key.notes` (package: `crates/key-notes`, `ui/note-editor/`, `NotePage.tsx`, `NoteLibrary.tsx`; `note-sources.ts`, `note-citations.tsx`, `note-reveal.ts` and `heading-anchors.ts` still beside the shell) | core | `org.key.notes` |
| Search and indexing | `key-index`, `key-embed`, `SearchPage.tsx`, `unified-search.ts` | core | `org.key.search` |
| Metadata | `plugins/org.key.metadata` (package: `crates/key-metadata` with the OpenAlex worker, Crossref, Update metadata, retraction notices, site icons and an article's PDF address, `direct_pdf`: Find PDF's and access's; `ui/`, `main/`); the rows it fills stay key-store's (`{identify,openalex,refresh,retractions,icons}.rs`) | core | `org.key.metadata` (provides `org.key.metadata.lookups`; asks `web.openalex`, `library.events`, `library.files`, `library.indexer`, `scheduler.jobs`) |
| Media | `key-store/src/media`, `Media*.tsx` | core | `org.key.media` |
| Files and terminal UI | `plugins/org.key.files` (package: `crates/key-linked-files`, `main/`, `ui/`); its shared rows in `key-store/src/linked.rs` | core | `org.key.files` (provides `org.key.files.items`) |
| AI providers † | `plugins/org.key.ai` (package: `main/`, `ui/`; the on-device models are the kernel's model store) | core | `org.key.ai` |
| Web reader and web search † | `plugins/org.key.web` (package: `ui/`, `main/`; the web search engine stays in the host) | core | `org.key.web` |
| Library (lists, inbox, tags, collections, duplicates, entities, relation map, properties, formulas, Markdown export, file names, the source move) | `plugins/org.key.library` (package, plugin-packages.md §32: `crates/key-library-app`, `ui/` with `ReferenceLibrary.tsx`, `LibraryTable.tsx`, `InboxPage.tsx`, `Tag*.tsx`, `DuplicatesView.tsx`, `EntityPage.tsx`, `RelationMap.tsx`, `main/`); the content store (`crates/key-library`, key-store's tables) is the kernel's, as are links, highlights, records, projects, documents and file storage (their actions and commands); `WorkspaceContent.tsx` is the shell's | app | `org.key.library` (provides `org.key.library.main`, `.page`, `.works`, `.filters`, `.items`, `.entities`, `.look`, `.surfaces` and others; asks `org.key.shell.library`, the host's `library.import`, `library.files`, `library.indexer`, `library.add` and `citations.text`) |
| Reading list | `plugins/org.key.reading` (package: `crates/key-reading`, `main/`, `ui/`); its shared rows in `key-store/src/reading.rs` | app | `org.key.reading` (provides `org.key.reading.status`, `.events`, `.list`) |
| RSS | `key-store/src/feeds.rs`, `FeedsManager.tsx`, `feeds-*.tsx` | app | `org.key.feeds` |
| Systematic review | `key-review`, `renderer/review/` | app | `org.key.review` |
| Canvas | `plugins/org.key.canvas` (package: `crates/key-canvas`, `ui/`), `store_canvas*` | app | `org.key.canvas` |
| key-agent | `plugins/org.key.agent` (`crates/key-agent-core`, its own `key-agent-host` process) [C] | app | `org.key.agent` |
| Local API and MCP | wave/b2-api [B2] | app | `org.key.api` |
| CLI | B3 | app | `org.key.cli` |
| Zotero sync | `key-zotero`, `ZoteroSyncSettings.tsx`, `zotero-*.ts` | app | `org.key.zotero` |
| EndNote sync, .bib sync † | `key-endnote`, `main/endnote-sync.ts`, `main/bib-sync.ts` | app | `org.key.endnote`, `org.key.bibtex` |
| AI property fill † | `fill*.rs`, `FillSheet.tsx`, `main/actions-fill*` | app | `org.key.fill` |
| Literature database search † | `key-connectors`, `DatabaseSearchPage.tsx`, `db-*.tsx` | app | `org.key.literature` |
| Institutional access † | `plugins/org.key.access` (package: `crates/key-access` with the routing, institution search, publishers' sign-in addresses and pace and their data; `main/`, `ui/`) | app | `org.key.access` (provides `org.key.access.route`; asks `metadata.scholarAccess` for its three requests and `direct_pdf`, and `org.key.browser-bridge.connection`) |
| GPUI reader experiment | `experiments/gpui-pdf-reader`, `key-*-gpui`, `key-extension-*` | outside the app | prior art, see [§3.2](#32-wasm-components) |

---

## 2. Kernel

### 2.1 Where it runs

| Part | Process | Why |
|---|---|---|
| Authority: plugin registry, grants, audit log, scheduler ledger, action routing table | new app-scope Rust process `key-kernel-host`, supervised by main like the other hosts (`main/rust-bridge.ts`) | Rust owns policy (memory `core-logic-in-rust`); one writer for app-wide sealed state |
| Per-workspace enforcement: plugin data tables, JSON indexes, journal events, store integrity | `key-kernel` linked into each `key-desktop-host` | the store already lives there; no extra hop on data calls |
| TS context: window routing, JS workers, webviews, and thin presenters for window-bound OS UI (sheets, drag sessions) | Electron main | UI and windows may live in Node (memory) [U] "TS context" |
| Native OS services and the Keychain | `key-kernel-host` (Rust, `objc2`, `security-framework`) | every native OS interface is a kernel service in Rust [Q12] |
| WASM plugin instances | new `key-plugin-host` (wasmtime), supervised by main | a runtime bug or OOM cannot take the authority down ([VSC] extension host isolation) |

Main stamps every request with its **caller** (`user`, `plugin:<id>`, `client:<tokenId>`,
`agent:<session>`); a caller never names itself. Workspace hosts accept plugin-originated calls
only with a grant stamp from the authority over their existing stdin channel, which only main
writes.

### 2.2 Plugin lifecycle and manifest

| State | Meaning | Leaves by |
|---|---|---|
| `installed` | package verified, manifest valid (`Manifest::validate`), no grants yet | enable + install-time grant sheet |
| `enabled` | contributions visible (menus, panels, settings) though no code runs | first trigger, or disable |
| `active` | an instance is loaded and serving | idle timeout, disable, crash |
| `resident` | active and never idle-unloaded; needs the `resident` grant [U] | revoke, disable |
| `disabled` | contributions withdrawn; data kept | enable, uninstall |
| `quarantined` | 3 crashes or budget kills in 10 minutes; acts as disabled until the user re-enables | user |

**Activation is implicit from the manifest** ([VSC] derives activation from contributions since
1.74): a menu or keybinding runs an action; a panel, inspector section or view is shown; a
hook or event filter matches; a scheduled job is due; a seam the plugin provides is called. There
is no `onStartup` except `resident`.

**Registrations undo themselves.** Every provider, action, contribution, hook and listener is
registered through a disposer the registry owns ([Cordis] `ctx.effect()`); disabling a plugin
runs them in reverse order. Consumers of a seam whose provider vanished see it as absent
(optional) or become inactive until a provider returns ([Cordis] `inject`).

**Manifest fields** (types: [`manifest.rs`](../../crates/key-plugin-api/src/manifest.rs),
[`index.ts`](plugin-interfaces/ts/src/index.ts)):

| Field | Purpose |
|---|---|
| `manifestVersion`, `id`, `name`, `version`, `publisher`, `description`, `license` | identity; `id` is reverse-DNS, starts with `publisher.id`, and namespaces the plugin's actions, keys and data |
| `layer` | `core`/`app` are exactly the `org.key` plugins; third parties are `user` |
| `keyApi` | semver requirement on the plugin API ([§7](#7-api-versioning-and-stability)) |
| `runtime` | `declarative`, `rust` (first-party only), `wasm` (component + WIT world), `jsWorker` (entry module) |
| `dependencies` | plugin ids with semver ranges; prefer `consumes` |
| `provides`, `consumes` | seams with versions, priority and when-condition ([§2.3](#23-services-and-seams)) |
| `permissions` | requests with a reason; `optional` ones are asked on first use ([§2.7](#27-permissions-and-grants)) |
| `contributes` | every contribution point ([§2.6](#26-contributions-and-when-conditions)) |
| `hooks`, `events` | interception and durable-event filters ([§2.5](#25-events-and-hooks)) |
| `data` | JSON fields, collections, indexes, record version, upgrade export ([§2.8](#28-plugin-data)) |
| `scheduling` | share, idle unload, resident request, jobs ([§2.9](#29-scheduler)) |
| `distribution` | min Key version, channel, digest, signature ([§9](#9-the-directory)) |

**A full manifest**, every section used. The canonical copy is
[`examples/replications/manifest.json`](plugin-interfaces/examples/replications/manifest.json);
a test keeps this block equal to it and validates both.

<!-- manifest:replications -->
```json
{
  "manifestVersion": 1,
  "id": "org.example.replications",
  "name": "Replications",
  "version": "1.2.0",
  "publisher": { "id": "org.example", "name": "Example Lab", "url": "https://example.org" },
  "description": "Shows whether a study has been replicated, and keeps checking.",
  "license": "MIT",
  "layer": "user",
  "keyApi": "^0.1",
  "runtime": { "kind": "wasm", "component": "replications.wasm", "world": "key:plugin/plugin@0.1.0" },
  "consumes": [
    { "seam": "metadata.resolvers", "version": "^1" },
    { "seam": "cite.processor", "version": "^1", "optional": true }
  ],
  "permissions": [
    { "permission": { "kind": "itemsRead", "kinds": ["source"] }, "reason": "Reads the DOI and title of your sources." },
    { "permission": { "kind": "actions", "patterns": ["library.source.get", "ui.tab.open"] }, "reason": "Opens the replication study you pick." },
    { "permission": { "kind": "network", "hosts": ["api.replications.example.org"] }, "reason": "Asks the replication database about DOIs." },
    { "permission": { "kind": "secrets" }, "reason": "Keeps your replication database API key in the Keychain." },
    { "permission": { "kind": "intercept", "hooks": ["export.write"] }, "reason": "Adds the replication status to exported references." },
    { "permission": { "kind": "background" }, "reason": "Re-checks studies once a week." }
  ],
  "contributes": {
    "actions": [
      {
        "name": "org.example.replications.check",
        "title": "Check Replications",
        "description": "Look up replication studies for explicit sources and store the result on each.",
        "mutates": true,
        "params": {
          "type": "object",
          "properties": { "workspaceId": { "type": "string" }, "ids": { "type": "array", "items": { "type": "string" } } },
          "required": ["workspaceId", "ids"],
          "additionalProperties": false
        },
        "result": { "type": "object", "properties": { "checked": { "type": "integer" } }, "required": ["checked"] }
      },
      {
        "name": "org.example.replications.recheckStale",
        "title": "Re-check Stale Replications",
        "description": "Re-check sources whose result is older than a week.",
        "mutates": true,
        "params": { "type": "object", "properties": { "workspaceId": { "type": "string" } }, "required": ["workspaceId"], "additionalProperties": false },
        "result": { "type": "object" }
      }
    ],
    "menus": [
      { "menu": "item/context", "action": "org.example.replications.check", "group": "lookup", "when": "item.kind == 'source' && item.hasDoi" },
      { "menu": "palette", "action": "org.example.replications.check", "when": "selection.count >= 1" }
    ],
    "keybindings": [{ "action": "org.example.replications.check", "mac": "cmd+alt+r", "when": "view == 'library' && selection.count >= 1" }],
    "inspectorSections": [
      { "id": "status", "title": "Replications", "kinds": ["source"], "ui": { "kind": "tree", "render": "render-inspector" }, "order": 40, "when": "item.hasDoi" }
    ],
    "columnTypes": [
      {
        "id": "status",
        "title": "Replication status",
        "icon": "arrow.triangle.2.circlepath",
        "value": { "type": "object", "properties": { "state": { "enum": ["replicated", "failed", "mixed", "none"] }, "count": { "type": "integer" } } },
        "cell": { "kind": "tree", "render": "render-cell" },
        "sortKey": "$.state"
      }
    ],
    "settings": [
      {
        "id": "general",
        "title": "Replications",
        "icon": "arrow.triangle.2.circlepath",
        "schema": {
          "type": "object",
          "properties": {
            "checkNewSources": { "type": "boolean", "default": true, "title": "Check new sources automatically" },
            "staleAfterDays": { "type": "integer", "minimum": 1, "maximum": 90, "default": 7, "title": "Re-check after (days)" }
          }
        }
      }
    ],
    "contextKeys": [{ "key": "org.example.replications.hasResult", "description": "The focused source has a stored result." }]
  },
  "hooks": [{ "hook": "export.write", "mode": "waterfall", "priority": -10, "when": "export.format == 'csl-json' || export.format == 'ris'" }],
  "events": [
    { "event": "item.created", "when": "item.kind == 'source' && item.hasDoi", "class": "background", "batchMs": 2000 }
  ],
  "data": {
    "version": 2,
    "upgrade": "upgrade-record",
    "itemFields": {
      "kinds": ["source"],
      "schema": {
        "type": "object",
        "properties": { "state": { "type": "string" }, "checkedAt": { "type": "string", "format": "date-time" }, "studies": { "type": "array" } }
      },
      "indexes": [{ "name": "byState", "paths": ["$.state"] }],
      "queryable": [{ "field": "state", "label": "Replication", "type": "select", "options": ["replicated", "failed", "pending"] }]
    },
    "collections": [
      {
        "name": "lookups",
        "scope": "cache",
        "schema": { "type": "object", "properties": { "doi": { "type": "string" }, "response": { "type": "object" } } },
        "indexes": [{ "name": "byDoi", "paths": ["$.doi"], "unique": true }]
      }
    ],
    "quotaBytes": 20000000
  },
  "scheduling": {
    "share": 5,
    "idleUnloadSecs": 30,
    "memoryMb": 32,
    "jobs": [
      { "id": "weekly", "action": "org.example.replications.recheckStale", "everySecs": 604800, "class": "idle", "when": "power.onBattery == false && network.online" }
    ]
  },
  "distribution": {
    "minKeyVersion": "0.9.0",
    "homepage": "https://example.org/key-replications",
    "repository": "https://github.com/example/key-replications",
    "icon": "icon.png",
    "categories": ["metadata", "research integrity"],
    "channel": "sideloaded",
    "contentDigest": "sha256:9f2c4d1e7b3a5c6d8e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d"
  }
}
```

### 2.3 Services and seams

A **seam** is a service with three roles ([DSH] capability-seams): a **definition** (the
interface: a set of catalogue actions plus, for Rust, a trait), **providers** that implement it,
and **consumers** that call it. One role alone is not a seam. Consumers name the seam and a
semver range, never the provider.

| Cardinality | Meaning | Example |
|---|---|---|
| `single` | one active provider; the user picks it in Settings › Plugins | `pdf.renderer`, `cite.processor` |
| `multi` | all providers contribute; consumers see the union | `files.importers`, `search.providers`, `share.targets` |
| `chain` | providers asked in priority order (filtered by their `when`) until one answers | `metadata.extractors`, `metadata.fulltext` |

**Sealed seams** have one provider, the kernel; no plugin may provide or hook them, and their
actions are not interceptable [U]:

| Sealed seam | What it guards | Today |
|---|---|---|
| `kernel.secrets` | credentials, API keys; plugins name a secret, never read it ([WIT `net.secret-placement`](plugin-interfaces/wit/key-plugin.wit)) | `main/secrets.ts` |
| `kernel.scheduler` | allocation, classes, shares, residency | `priority.rs`, `viewer-residency.ts` |
| `kernel.plugins` | install, enable, quarantine, the registry | new |
| `kernel.permissions` | grants and their checks | new |
| `kernel.store.integrity` | transactions, migrations, journal, undo | `key-store` |
| `kernel.sync.conflicts` | conflict resolution (future sync) | new |
| `kernel.updates` | package signatures, app and plugin updates | new; `key-extension-package` verifies digests |
| `kernel.audit` | the audit log of sensitive calls | new |
| `kernel.history` | undo, redo and the edit history; plugins observe `history.changed` but never provide or intercept it [Q6] | `library.history.*`, `journal.rs` |
| `process.run` | running programs: the user's R and Python (the review) and Key's on-demand engines (key-models `engines`), confined to the caller's folder, no network unless asked, cancellable; a replacement would see and run anything | `crates/key-process` |
| `os.dialogs` | file and folder open/save panels; a replacement would see every file the user picks. Plugins call it with `os [dialogs]` [Q15] | `dialog.show*` in main |
| `os.dragOut` | dragging items out as files; a replacement would see every file the user drags. Plugins call it with `os [dragOut]` [Q15] | `webContents.startDrag` |

**Open seams** (the full table is `SEAMS` in [`seam.rs`](../../crates/key-plugin-api/src/seam.rs)):
`os.share`, `os.mail`, `os.notifications`, `os.files`, `os.services` ([§2.11](#211-native-os-services)),
`kernel.sync.transport`, `kernel.settings.storage`, `pdf.renderer`, `pdf.text`, `ocr.engine`,
`cite.processor`, `cite.styles`, `cite.locales`, `office.engine`, `office.citations`,
`database.columnTypes`, `database.formula`, `note.editor`, `search.index`, `search.providers`,
`search.embeddings`, `metadata.extractors`, `metadata.resolvers`, `metadata.fulltext`,
`media.transcriber`, `files.storage`, `files.importers`, `files.exporters`, `share.targets`,
`documents.insertTargets`,
`ai.models`. A plugin may also define seams under its own id (`org.example.x.something`).

**Replacing a core plugin** = installing a provider for its `single` seam and choosing it. Turning
off a core plugin lists its dependents first (from `consumes`); dependents with a required use
become inactive, as [Cordis] does when an injected service disappears. A replacement's *UI* is a
kit tree or a webview; native React stays first-party [Q14].

### 2.4 The action register

B1's catalogue *is* the kernel's action register. Its spec shape (`name`, `title`,
`description`, `mutates`, `params`, `result`, `contexts`, `target`) is kept [B1]. Changes:

| # | Change | Why |
|---|---|---|
| 1 | Every spec has an **owner** plugin; routing uses owner + `target`, not the name prefix. `main/actions.ts` routes by `ui.`/`workspace.`/`library.` today | a plugin's namespace names who owns it, not which process runs it |
| 2 | Registration is reversible; disabling a plugin withdraws its actions, menus and keybindings | [Cordis] effects |
| 3 | Add `destructive` (B2 maps it to MCP `destructiveHint`) | [B2] annotations |
| 4 | Every call carries `caller`; the authority checks the caller's grants before routing | [U] permissions |
| 5 | `action.run` is a waterfall hook: interceptors may rewrite params or answer instead, except for actions of sealed seams, including `history.*` | [U] "intercept almost any logic", [Q6] |
| 6 | A5's command registry (`renderer/commands/registry.ts`) becomes the shell's keybinding/menu layer over actions; its `when` objects convert one way into when-strings (`When::from_equalities`) | [B1] goal 1 |
| 7 | Third-party names start with the plugin id (`org.example.replications.check`); first-party plugins own short namespaces reserved by the kernel (`library`, `note`, `database`, `ui`, …) | [VSC] command ids |
| 8 | Per-action `since` and `deprecated` metadata; renamed actions keep their old name as an alias for the deprecation window | [§7](#7-api-versioning-and-stability) |

**Exposure (2026-12-04).** Every action is reachable: the API, MCP, the CLI and agents list
and call every action through their grants. A third-party plugin may opt one action out with
`"expose": false`; first-party plugins expose everything. Actions that change a client's
permissions, keys or pairings (`personOnly`), changes through a sealed seam and destructive
actions are not refused: Key asks the person in its own sheet. `shellOnly` actions run in the
frontmost workspace window for a client. Plugin data (`plugin.data.*`) is reachable too: a client
names the plugin, and its grant covers that plugin's namespace.

### 2.5 Events and hooks

[DSH] separates durable facts from live interception points; [Cordis] fixes each event's dispatch
mode as part of its contract. Key keeps both:

| | Durable event | Waterfall hook | Serial hook |
|---|---|---|---|
| When | after commit | inside the operation, before commit | inside the operation, before commit |
| Source | the store journal (`journal.rs`, `changes.rs`) | the kernel or a core plugin | the kernel or a core plugin |
| Listener may | observe | rewrite the value, or answer instead (no `next`) | veto, in order |
| Delivery | at least once, journal order, with a cursor; batched by `batchMs` | synchronous, priority then install order | synchronous, in order |
| Budget | none (runs at the subscription's class, never interactive) | per listener, e.g. 50 ms; overrun skips the listener | same; `fail_closed` hooks treat an error as a veto |
| Permission | read grant for the data in the event | `intercept` naming the hook | same |
| Examples | `item.created`, `file.attached`, `note.saved`, `database.changed` | `action.run`, `item.create`, `metadata.merge`, `cite.insert`, `share.prepare`, `export.write` | `item.delete`, `pdf.open` |

Tables: `HOOKS` and `EVENTS` in [`hook.rs`](../../crates/key-plugin-api/src/hook.rs).

**Declared event filters** [U]. A subscription's `when` is evaluated by the kernel against the
event's context keys *before* waking the plugin: `{"event": "item.created", "when": "item.kind ==
'source' && item.hasDoi"}` never loads a plugin for notes. Handlers are idempotent (at-least-once).

**Sandboxed waterfalls are "before" listeners.** [Cordis] waterfalls are around-middleware
(`next()` mid-listener). Across a WASM or worker boundary that would hold an operation open on a
plugin's stack, so sandboxed listeners return `next(value)`, `answered(value)` or `veto(reason)`
([WIT `handlers.hook-result`](plugin-interfaces/wit/key-plugin.wit)); first-party Rust listeners
get full around semantics [Q5].

### 2.6 Contributions and when-conditions

Contributions are data the shell shows before the plugin runs ([VSC] contribution points); every
user-facing one carries a `when` [U]. Types: [`contribution.rs`](../../crates/key-plugin-api/src/contribution.rs).

| Point (`contributes.*`) | Shell surface | Triggers | Replaces today |
|---|---|---|---|
| `actions` | the action register (API, MCP, CLI, agent see them too) | — | Rust `Definition`s, TS UI specs |
| `menus` | `item/context`, `selection/context`, `text/selection` (was `pdf/selection`, still read), `note/context`, `tab/context`, `database/row`, `toolbar/view`, `app/{file,edit,view,tools}`, `palette` | runs `action` with the menu's context params | `itemMenuEntries` in `item-ui.tsx`, `command-menu.ts`, `selection-actions.ts` |
| `keybindings` | keyboard dispatcher; user remaps win | runs `action` | `CommandSpec.keys` |
| `shareTargets` | Share popover sections | runs `action` with `{items, payload}` | `renderer/share/providers.ts` |
| `panels` | sidebar, inspector, drawer, agent sidebar | shown | per-view sidebars |
| `inspectorSections` | the item inspector, ordered | shown for matching kinds | `SourceInspector.tsx` sections |
| `views` | tab content types; openers for item kinds | tab opened | `ui.content.open` kinds |
| `columnTypes` | database column type menu and cells | cell shown/edited | `DatabaseColumnTypeMenu.tsx`, `DatabaseCell.tsx` |
| `itemKinds` | new item kinds stored as plugin JSON on a base item | created/opened | fixed kinds |
| `extractors` | `metadata.extractors`/`fulltext`/identifiers chain | URL or media type match | `web_meta/`, `identify.rs` site code |
| `importers`, `exporters` | Import sheet, Share › Export as | file chosen | `BiblioSheets.tsx` formats |
| `searchProviders` | search scopes (library, scholarly, web) | query | `web-engines.tsx`, `db_*` connectors |
| `citationStyles` | style pickers (CSL 1.0.2 files) | style chosen | bundled CSL |
| `settings` | a page in Settings, form generated from JSON Schema with kit controls | opened | `settings-catalog.ts` |
| `themes` | Appearance › Theme | chosen | `native.css` blocks |
| `statusItems` | status bar | shown | `status-items.ts` |
| `activityItems` | the activity bar (Settings › Layout): `{id, title, icon, action, badge?, order?, when?}`, the person reorders and hides items (`<pluginId>/<id>`, kept by the kernel with the layout) | clicked | `contributions/activity.tsx`, `shell/ActivityBar.tsx` |
| `contextKeys` | adds `<pluginId>.*` keys usable in when-conditions | — | — |
| `browser` | add-on side panel, context menu, toolbar, site rules ([§5](#5-browser-add-on)) | page matches | `extensions/key-browser` hard-coded features |

**When-conditions** are a subset of [VSC]'s grammar: `==`, `!=`, `<`, `<=`, `>`, `>=`, `in`,
`&&`, `||`, `!`, parentheses, string/number/boolean literals
([`when.rs`](../../crates/key-plugin-api/src/when.rs), parsed and evaluated in Rust; the shell
gets a TS mirror sharing fixtures). Core context keys:

| Key | Values |
|---|---|
| `view` | `library`, `pdf`, `note`, `database`, `canvas`, `review`, `web`, `document`, `agent`, … |
| `item.kind`, `item.hasFile`, `item.hasDoi`, `item.fileType` | focused item |
| `selection.count`, `selection.kinds`, `selection.allHaveFiles` | current selection |
| `share.items.allHaveFiles`, `share.contentType` | Share popover input |
| `workspace.readOnly`, `workspace.kind` | focused workspace |
| `page.host`, `page.url` | browser add-on page |
| `export.format`, `import.format` | hooks on import/export |
| `editing`, `inputFocus`, `modal` | focus state (A5) |
| `platform`, `power.onBattery`, `network.online` | environment |

### 2.7 Permissions and grants

Types: [`permission.rs`](../../crates/key-plugin-api/src/permission.rs).

| Group | Permissions |
|---|---|
| Data | `itemsRead {kinds}`, `itemsWrite {kinds}`, `filesRead {mediaTypes}`, `filesWrite`, `annotationsRead`, `annotationsWrite`, `pluginData {plugin, write}` |
| Actions | `actions {patterns}` (`library.source.get`, `ui.tab.*`) |
| Extension | `intercept {hooks}`, `provide {seams}` |
| System | `network {hosts}`, `localService {ports}` (opt-in: HTTP to this computer's loopback on these ports, 1024–65535), `clipboardRead`, `clipboardWrite`, `openExternalUrl`, `os {services}` ([§2.11](#211-native-os-services)), `secrets` (own only), `ai` (may cost money) |
| Scheduling | `resident`, `background` |
| Browser | `browserPage {capabilities, sites}` |

| Rule | Detail |
|---|---|
| Grant scope | per plugin; data grants also per workspace, asked once in each workspace, with "All workspaces" offered in the sheet [Q13]; `browserPage` also per site [U] |
| When asked | required permissions in one install sheet, grouped as above, each with its manifest `reason`; `optional` ones on first use (Allow once / Always / Don't allow). Native sheets (memory `key-native-ux-preferences`) |
| Where checked | at each runtime's boundary ([§3](#3-runtimes)): host-function linker (WASM), worker port (JS), webview bridge, and by the authority for every action call |
| Static check | `Manifest::validate`: a hook needs `intercept`, a provider needs `provide`, `localService` names 1 to n distinct ports from 1024 to 65535 with a reason, a menu's action must be the plugin's own or granted, a browser site rule needs `browserPage` for every capability and site, jobs need `background`, resident needs `resident` |
| First-party | `org.key.*` plugins declare permissions too (for the lint, the monitor and docs) and are granted at build time |
| Revocation | Settings › Plugins › *plugin* › Permissions; takes effect on the next call; open webviews and workers are restarted |
| Local services | `localService {ports}` lets a plugin reach an engine the person runs on this Mac (`http://127.0.0.1:<port>`, `localhost`, `[::1]`). `net.decide` allows loopback only on the listed ports; every other private or LAN address stays refused. key-safe-http keeps `LocalhostDenied` as everyone's default; the plugin host opens the one port per hop (`HttpPolicy::allowing_loopback_ports`) only when main marks the hop after the kernel's allow. Example: `plugins/examples/local-transcriber` |
| Calling a seam | a third-party plugin runs an open seam's call actions (`SEAM_ACTIONS` in `seam.rs`: `media.transcribe*` for `media.transcriber`) only when its manifest `consumes` (or `provides`) that seam; its `actions` permission, the workspace grant and `itemsWrite` for a mutating call apply as for any action, and the call is refused while the seam's provider is off |
| Providing a callable seam | a provider of a seam in `SEAM_ACTIONS` names which of its own actions answers each seam action: `provides: [{seam: "media.transcriber", version, actions: {"media.transcribe": "com.example.local-transcriber.transcribe", …}}]` (third-party providers must; keys are the seam's actions, values its contributed actions under its id). Once the person picks it (Settings › Plugins › its page › Provides, `seams.choose`, kept in `plugins.json`), the kernel decides a call to `media.transcribe*` against the caller's grant and runs it as the mapped action in the provider's runtime. While the pick is off or uninstalled, or for an action it does not map, the action's own owner (`org.key.transcribe`) answers and the decision's `notice`, added to the reply, says why |
| Audit | every use of `filesRead`, `network`, `secrets`, `ai`, `os`, `clipboardRead` and every `itemsWrite` call is appended to the sealed audit log, which feeds the monitor |

### 2.8 Plugin data

JSON only; never schema changes to core tables [U]. Types: [`data.rs`](../../crates/key-plugin-api/src/data.rs);
built in key-store's [`plugin_data`](../../crates/key-store/src/plugin_data/mod.rs) (K2).

| Store | Shape | Table (kernel-owned, migration 022) |
|---|---|---|
| Per-item fields | one JSON value per (plugin, field, item) | `plugin_fields(plugin_id, field, item_id, item_kind, v, revision, data)` |
| Collections | named record sets with a scope | `plugin_records(plugin_id, collection, id, scope, item_kind, item_id NULL, v, revision, data)` |
| JSON-path indexes | declared in the manifest, `$.a.b` chains only; item-field paths start with the field (`$.state`, `$.state.code`) | `CREATE INDEX plugin_data_ix_… ON plugin_records(json_extract(data, '$.doi'), id) WHERE plugin_id = '…' AND collection = '…'`; created and dropped by the store from declarations (`plugin_data_indexes`), never by plugin SQL |
| Declarations and state | the manifest's `data` section; `active`, `dormant` or `deleted` | `plugin_data_plugins(plugin_id, version, declaration, state)` |

| Rule | Detail |
|---|---|
| Identity | the plugin is never a parameter of its own data calls: the kernel stamps the caller (`$plugin` on the host request, `callerPlugin` in the prepared call; `key_actions::prepare_as`). The `plugin.data.*` actions a plugin calls for itself fail without it |
| Versions | each record stores `v`; the manifest's `data.version` is current. Plugin code never runs in the workspace host, so upgrades run ahead of time through the plugin's own runtime (`main/plugin-runtime/upgrades.ts`): the store hands out a page of old values (`store_plugin_data_upgrade_pending`), the runtime runs the plugin's upgrade once per step (a JS worker's `upgrade(version, value)`, a WASM component's `data-upgrade` export `upgrade-record`), and the store writes back what passes the current schema where the value is unchanged since (`store_plugin_data_upgrade_apply`, not journaled). This runs before the plugin's first data call in a workspace (the gate waits for it), when the kernel turns the plugin on, and with the kernel's idle job `plugin.data.upgrade.step`. A read that still meets an old value fails with a clear message (the store's `Upgrader` seam stays for in-process upgraders) [U]. A plugin older than its stored data cannot declare |
| Writes | optimistic: a write may name the expected `revision` (0: only when absent). A plugin's own writes are not journaled; a write marked `undoable` (the user's edit, an inspector field) is, so undo and history cover it |
| Validation | each write is checked against the declared JSON Schema (`type`, `enum`, `const`, `properties`, `required`, `additionalProperties`, `items`, lengths and bounds) |
| Scope `item` | exported (the bundle, CSL-JSON `custom.keyPluginData`), synced, trashed, restored, merged and deleted with its item [U] |
| Scope `plugin` | the plugin's own data: exported and synced with the workspace (`workspace` in early sketches, still read) |
| Scope `cache` | rebuildable cache data only (API responses, thumbnails, derived lookups); stays on this device, never synced or exported, may be dropped at any time. Anything that cannot be rebuilt must use `item` or `plugin` [Q9] |
| Queryable fields | `itemFields.queryable` fields appear as properties: the search bar's field syntax, filters (`field: "plugin"`, `key: "<plugin>#<field>"`), sorts and groups (`plugin:<plugin>#<field>`) and table columns (`plugin.data.columns`, `plugin.data.columnValues`) |
| Searchable fields | A queryable field with `searchable: true` feeds its text into keyword search (the `plugins` column of `sources_fts` and its stems). Each write re-indexes only the sources it touched; turning `searchable` on or off, uninstalling or undoing re-indexes only the sources that hold the field |
| Database columns | A `pluginField` column (config `{key: "<plugin>#<field>"}`) shows a queryable field of each row's subject, read from `plugin_fields` when rows load; it sorts, filters and groups like a lookup and is never stored in the row |
| Quota | soft `quotaBytes`; over it, writes still succeed and `plugin.data.list` says so. A hard ceiling stops writes (`quota_exceeded`, the write rolls back): sixteen times the declared quota (at least 16 MB), 64 MB without one, never more than 512 MB; one value is at most 1 MB (`hard_quota`, `MAX_VALUE_BYTES`) |
| Uninstall | a sheet offers **Keep** (default; data stays dormant, still exported and synced, reattached on reinstall; its indexes and cache go), **Export, then delete** (JSON in `<library>/Plugin data/`), **Delete** (`plugin.data.delete`, destructive; undoable until the journal entry is compacted, then purged by `plugin.data.sweep`) |

### 2.9 Scheduler

Dynamic, sealed, built on key-store's classes (`Interactive`, `Foreground`, `Visible`,
`Background`, `Idle`; `PriorityPool` already serves connections best class first with aging) [U].
Types: [`scheduler.rs`](../../crates/key-plugin-api/src/scheduler.rs).

| Rule | Detail |
|---|---|
| Class of work | inherited from its trigger: a user gesture runs interactive; rendering a shown panel runs foreground or visible; events run at their subscription's class (background by default); jobs run idle. A plugin cannot raise its class |
| Foreground first | a higher class always goes first; background loops yield (`yield_if_needed`) as today |
| Short writes | the store has one writer: bulk writes (`insert_sources` for imports and Inbox adds, `replace_chunks`, vectors, the stem rebuild) commit `WRITE_BATCH` (200) rows per transaction with `yield_if_needed` between, and do their CPU work (stemming, language detection) before taking the writer. Pure reads (`meta`, `source_by_hash`) use the readers. `Store::open` runs schema migrations only; one-time backfills and log trims run after it (`maintain_after_open`, batched) |
| Across workspaces | each host reports a user's click, keystroke or scroll to the kernel's ledger (`scheduler.report {kind: interaction}`, at most every 250 ms). The ledger's preemptions (the person is at it, better work waits, a plugin paused, pressure) become `scheduler.permit.yield {host, ticket}`, carried by main's scheduler bridge to the host as `scheduler_remote {yield}`; the host's next checkpoint in that background loop (`yield_if_needed`, never while it holds a connection) gives the slot back and waits for a new one |
| Work queues | per-document queues (key-scheduler `queue`) take the ledger slot while the job is still theirs to give back: while a background job waits for its slot, an urgent job (`priority > 0`, the opened document's analysis and lookups) that outranks it takes the worker, and the waiting job goes back in the queue with its age. The opened document's jobs also start while the person reads |
| Events | a database's `database-changed` goes out at once and then at most every 150 ms during bulk work, the last revision always last |
| The person is busy | `processing_interaction` (a reader's scroll or zoom, and office input and scrolling, library tables and notes) marks a burst of input: while it lasts (input under 500 ms apart) no background or idle work starts and running work yields; layout helpers are frozen (SIGSTOP) and bulk embedding sends no batch. A burst longer than 5 s lets background work through in slices, 1 s in every 5 s, so it never starves (`Scheduler::reading`); stopping frees it at once |
| Shares, not caps | within a class, plugins with pending work get CPU slots, store connections and network concurrency in proportion to `share` (1–100, default 10; first-party core 100), by stride scheduling. A share is a floor under contention, never a ceiling [U] |
| Borrowing | capacity a class does not use goes to the next class down; capacity a plugin does not use goes to the others in its class [U] |
| On-demand activation | the first trigger loads the instance ([§2.2](#22-plugin-lifecycle-and-manifest)) |
| Idle unload | after `idleUnloadSecs` without work (default 60); the two most recently used instances stay warm, the rule `viewer-residency.ts` uses for viewers (`WARM_VIEWERS = 2`) |
| Workspace hosts | main retires an idle workspace host (`Registry.retireIdle`, checked every 15 s, `host_can_suspend` must agree): a minute after the last call made for a person. A workspace a window shows also waits a minute after any call. One no window shows is asked only by background work (a scheduled sync such as Zotero's, jobs that run in every running workspace; calls marked `$background`), which does not keep its host: it goes once the sync and the indexing it brought are done, and the job's next run starts it again, so it never stays up with its search model between runs (`retirable`). Key Sync's timer asks a workspace whose host is not running at most every five minutes (`RESTING`, org.key.zotero `main/sync.ts`; plugins see `running` in `workspaceFolders`), not at Zotero's steady 15 s, so it does not start the host again at once; a window's focus still syncs it now. The scheduler's own traffic (`scheduler_remote`) is no use at all and never starts a host that retired |
| Resident slots | only with the user's `resident` grant; shown in the monitor with their cost [U] |
| Scheduled jobs | the kernel wakes the plugin for `jobs[]`: never early, delayed under battery or load (`power-state.ts`), a missed run runs once later [U] |
| Residency | B1's `library.database.residency` and main's viewer residency become one kernel request, `scheduler.residency.set {target, state: shown/warm/putAway}` |
| Safety limits | per call: WASM fuel and epoch deadline, worker wall time; per instance: memory ceiling (default 32 MB, as `key-extension-wasm` sets). These are safety limits that stop runaways, not resource caps: the user can raise them per plugin in the monitor [Q7] |
| Metering | every host command is booked to its plugin (CPU and wall time). Outside commands: key-index's threads book their CPU to `org.key.search` (key-index `meter`, reported every 5 s); every safe-HTTP hop books its bytes to the plugin whose command sent it, else to the shared client's feature (`key-safe-http` `meter`, host `PURPOSES`); a plugin's `net.fetch` hops are booked in main (`plugin-runtime/net.ts`); AI tokens are booked by who asked: fill's runs (its crate), the assistant's own asks (`org.key.ai`), the review's screening and each agent turn (the plugin's `usage`, from the agent runtime's `turn.completed.tokens`) |
| Idle borrowing in plugins | key-index reads up to three documents at once while the ledger lends background work more slots than its floor (`backgroundLimit`, idle borrowing); pause, the power policy's hold and pressure still stop the extra readers |
| Unload | the ledger's unload reaches compiled-in instances too: `Instance::unload` lets go of what is rebuilt on demand (Search drops its model while not indexing). The kernel's unload reaches every host as `scheduler_remote {unload}`; a host on its own unloads from its own tick. Scheduled jobs run as actions for every runtime (main's `PluginData.runJobs`) |
| Memory of compiled-in plugins | not measured per instance, and not limited: compiled-in plugins share the host's one heap, threads and the store's connection pool and caches with each other and with the kernel's own code, so no allocation belongs to one plugin (a store page cache or a decoded PDF serves several). Counting by thread would book shared caches to whoever touched them first and miss memory freed on other threads; a tagging allocator would slow every allocation in the host. The host process's memory is shown as the host's row (`app.getAppMetrics()`), and sandboxed runtimes (WASM, JS workers) are measured and limited per instance. A compiled-in plugin that needs its own limit moves to a runtime of its own |

#### UX-first scheduling

What the person clicks and sees goes ahead of background work, and slow background work never
brings the app down. Where that holds outside the hosts:

| Where | Rule |
|---|---|
| Gesture mark (`preload/gesture.ts`) | a call made within 300 ms of a trusted click or key press carries `gesture: true` (raised to interactive by the bridge); a caller's own `gesture` or `priority` is never changed |
| Bridge lanes (`main/rust-bridge.ts`) | six regular requests in flight, interactive quick calls four beyond that, background two. Slow work (the host's `slowPrefixes`, manifest `scheduling.commands` `slow`): at most three not the person's, background at most two of those, and the person's own slow requests (a gesture or `interactive`, capped at foreground) one slot beyond (`SLOW_USER_RESERVED`), going first within their class |
| Deadlines (`rust-bridge.ts`) | a quick request has 60 s (queue time included; the caller's `timeoutMs` wins). Past it, the request fails alone ("timed out; reload state before retrying"), its late answer is dropped and its slot freed; the process goes on. Slow and background work waits at most ten minutes to be sent and has no deadline once sent |
| Liveness (`rust-bridge.ts` `Liveness`) | a process is ended only when wedged: while requests wait on it and it has written nothing for 15 s, the workspace host is sent `host_priority_table` (answered on its reader thread, ahead of every lane); no output 45 s after that ends it, every waiting request fails, and the next call starts it again. Hosts without a probe (kernel, office, agent, plugin host) are ended after a request past its deadline and two minutes of silence |
| Batch tags | Find PDF over many (`through: "many"`: the library's bulk run, Find PDF after an add, a review's full texts) goes to the host with `$background: true` (`main/web-search`) |
| Action replies (`main/actions.ts`) | an action's caller is answered as soon as the host's result is known; the kernel's facts and main's notices for it follow in order on the bus (`delivered()` resolves once they are out) |
| Browser route (`org.key.access` `access-route.ts`) | one fetch holds the browser; Find PDF for one article goes ahead of a run's waiting items, a run's item steps aside between its steps for it, and lets it go while waiting for the person. One article may skip a publisher's pause once, never twice in a row |
| AI provider (`org.key.ai` `scheduler.ts`) | one gate for the app: remote providers four requests, background (fill) at most three; while an ask of the person's waits, fill sends nothing new; a local model takes one, and the person's ask is next. A 429 holds every request back (Retry-After, else 1 s doubling to a minute) |
| Network (`key-safe-http`, [network.md](network.md)) | a thread carries its network priority; per-host gates (OpenAlex, Crossref, Semantic Scholar) let the best priority through first, keep the polite spacing and share a 429's cooldown (capped at 60 s); a click's request fails fast instead of waiting out a cooldown. Automatic model downloads pause while the person waits on the network; a stopped plugin's hops are cancelled |

### 2.10 Activity monitor

Settings › Plugins › Activity, modelled on macOS Activity Monitor; also readable as
`kernel.activity.list` for the API and the agent [U].

| Column | Source |
|---|---|
| Plugin, layer, state (active, idle, resident, quarantined), last activation reason | registry |
| CPU time (last minute, last hour), wall time in hooks, p95 call latency | scheduler ledger |
| Calls: actions, hooks, events, renders; errors and budget overruns | scheduler ledger |
| Memory (per instance), stored data (per workspace) | runtimes, `plugin_records` |
| Network requests and bytes per host; permission uses | audit log |

Row actions: Unload now, Disable, Revoke a permission, Reset share, Raise limits (time and memory, [Q7]). A plugin over budget or
quarantined shows why in one line.

JS workers have no per-worker heap measure ([§3.3](#33-sandboxed-js-worker)): each pooled
renderer is its own row ("JS plugin renderer N", its tier and workers, measured from
`app.getAppMetrics()`; it can't be paused or unloaded), and each JS plugin's row carries an even
share of its renderer, marked as an estimate (`main/plugin-runtime/worker-usage.ts`).

### 2.11 Native OS services

Every native OS interface is a kernel service in Rust, exposed as a seam behind the `os`
permission; features that use one are plugins [Q12]. Sharing, mail, notifications, open-with and
reveal, and system services keep the kernel as default provider and accept replacements (a
webmail composer for `os.mail`), which the user picks under Providers. **File and folder dialogs
and drag-out are sealed** [Q15]: plugins may call them, with permission, but cannot provide or
intercept them, because a replacement would see every file the user picks or drags. Window-bound presentation (sheets attached to a window, drag sessions) is drawn by a
thin presenter in main, because only the process that owns the window can; the Rust service
decides, resolves handles, checks the grant and writes the audit log.

| Seam | Actions (sketch) | macOS implementation | Grant | Replaceable | Replaces today |
|---|---|---|---|---|---|
| `os.share` | `os.share.show {attachments, text, urls}` | `NSSharingServicePicker` (presenter in main) | `os [share]` | yes | `main/share.ts` `ShareMenu` |
| `os.mail` | `os.mail.compose {to, subject, body, attachments}` | `NSSharingService` `composeEmail` | `os [mail]` | yes | nothing (Electron has no API) |
| `os.notifications` | `os.notification.post/withdraw` | `UNUserNotificationCenter` | `os [notifications]` | yes | `app-notices.ts` |
| `os.dialogs` | `os.dialog.open/save {kinds, multiple, folders}` → file handles | `NSOpenPanel`/`NSSavePanel` (sheet via main) | `os [dialogs]` | **sealed** | `dialog.show*` calls in main |
| `os.files` | `os.file.openWith {app?}`, `os.file.reveal` | `NSWorkspace` | `os [openWith]` | yes | `file-open-in.ts`, Show in Finder |
| `os.dragOut` | `os.drag.start {attachments}` | file promises (`NSFilePromiseProvider`, session via main) | `os [dragOut]` | **sealed** | `webContents.startDrag` calls |
| `os.services` | `os.services.provide`, `os.services.invoke` | `NSServices`, `NSApp.servicesProvider` | `os [systemServices]` | yes | none |
| `kernel.secrets` (sealed) | `secrets.has`, `secrets.set` (via Settings only), secret placement in `net` | Keychain (`security-framework`) | `secrets` | **sealed** | `main/secrets.ts` `safeStorage` |

Files cross these services as handles (`{workspaceId, itemId, file}` or a dialog result), never as
paths a sandboxed plugin can read. As built: `os.share.show`, `os.drag.start` and `os.mail.compose`
take `files: [handle]`, `os.file.*` take `file: handle`. The kernel refuses paths from plugin
callers and handles outside the caller's workspaces (`policy.rs` `file_handles`); after its
decision main resolves each handle to the item's file through the workspace host
(`withResolvedFiles` in `main/actions-ui.ts`), and a plugin's share answers without paths. Trusted
callers (the person's windows, main, granted clients and agents) may pass either; their paths stay
confined to their file folders.

`os.services.provide` (as built, `crates/key-kernel/src/services.rs`): a plugin with
`os [systemServices]` declares `contributes.systemServices: [{id, title, action, returnsText?}]`,
each running one of its own actions with `{text}`. Packaging writes the entries of the plugins
Key ships into Info.plist's `NSServices` (port `KeyServices`, message `keyService`, user data
`<plugin>/<id>`; electron-builder's `afterPack`, `scripts/after-pack-services.cjs`, asks the packed
kernel with `--services-plist json`). Electron gives main no `NSApp.servicesProvider`, so the
kernel starts a helper (`key-kernel-host --os-helper services`) that registers the provider with
`NSRegisterServicesProvider` and runs an AppKit loop. A request goes helper → kernel (plugin on,
granted, declared; audited) → main (`os.services.requested`, run through the gate as the person,
`main/services-provider.ts`) → kernel (`os.services.reply`) → helper → the other app. Entries are
fixed when Key is packaged: a plugin installed later cannot add one to the signed bundle's
Info.plist.

`kernel.secrets` per plugin (as built, `crates/key-kernel/src/plugin_secrets.rs`): a plugin with
`secrets` has its own namespace (`plugin:<id>:<name>`). The person sets values in Settings ›
Plugins › the plugin › Secrets; the plugin asks `secrets.has` and names a secret in a `net`
request (`{name, query}` or `{name, header}`), which the kernel places into the first hop to a
host its `network` grant lists (`secrets.plugin.place`), never a redirect. Values never reach the
plugin, main's own key lists or host preludes; every use is audited. These are kernel commands,
not catalogue actions, so API clients cannot reach them.

---

## 3. Runtimes

| Runtime | For | Language | Isolation | Reaches the API through | UI |
|---|---|---|---|---|---|
| **Rust, compiled in** | first-party core and app plugins | Rust (+ native React halves) | none (trusted, signed with the app) | the kernel's Rust `Registrar` in-process; TS halves through the renderer's plugin context | native React components (`UiSource::Native`) |
| **WASM component** | third-party logic in any language | Rust, C, Go, Python, JS (via `componentize-*`) | wasmtime: no ambient authority, fuel + epoch, memory limit | imported WIT interfaces, linked only when granted | `render` export returns kit trees |
| **Sandboxed JS worker** | third-party logic and UI in TS/React | TS/JS | Chromium renderer sandbox, no Node, CSP `default-src 'none'` | one `MessagePort` to main's router | React with Key's reconciler → kit trees [Ray] |
| **Sandboxed webview** | escape hatch: canvases, charts, editors the kit cannot express | HTML/JS | Chromium sandbox, per-plugin partition, strict CSP | `postMessage` bridge to the router | its own pixels, inside a shell panel |

### 3.1 Rust, compiled in

Each first-party crate exports `plugin() -> NativePlugin { manifest: include_str!("plugin.json"),
register }`; the host binaries list them statically. `register(&mut Registrar)` provides seams,
actions and hooks; every call returns a disposer the registry keeps ([Cordis]), so toggling a core
plugin off in Settings works without a restart. The renderer halves register their native
components under the same plugin id (`definePlugin({id, panels: {…}})`). Same manifest, same
checks, same monitor rows as third parties; only the runtime is trusted.

### 3.2 WASM components

| Decision | Choice | Why |
|---|---|---|
| Engine | Wasmtime with the component model | typed WIT interfaces; already in the repo (`crates/key-extension-wasm`, wasmtime `=45.0.1`, fuel 2M/call, epoch 2 ms ×5, 32 MB) [CM] |
| Not Extism | rejected | its ABI is untyped bytes over core modules; we would hand-maintain a second schema beside the catalogue's [Ext] |
| WASI | 0.2 now, linking only `wasi:random` and `wasi:clocks/monotonic-clock`; no filesystem, sockets or environment. Move to 0.3 for streaming plugins once its async `future`/`stream` are stable in wasmtime and the guest toolchains [CM] | least authority |
| Contract | as built: [`crates/key-plugin-host/wit`](../../crates/key-plugin-host/wit/plugin.wit) (worlds `plugin`, `ui-plugin`, `listener`, `upgrading`, `extractor`; `key:api` actions). `data` is the plugin's own store (§2.8) as typed calls over `plugin.data.*`, linked when the manifest declares `data`; world `ui-plugin` exports `ui` (`render`, `on-ui-event`): kit trees for the plugin's contributed surfaces, checked against the kit by the host and drawn by the shell like a JS worker's (`main/plugin-runtime/wasm-surfaces.ts`). world `upgrading` exports `data-upgrade` (`upgrade-record`), loaded like `ui` from any plugin component that has it (§2.8). The sketch [`key-plugin.wit`](plugin-interfaces/wit/key-plugin.wit) keeps the rest of the plan | — |
| Typed actions | WIT generated from the catalogue's JSON Schemas ([`wit.rs`](../../crates/key-plugin-api/src/wit.rs)): one interface per namespace, closed scalar params become record fields, open shapes stay `json`. A test generates WIT for all 164 B1 desktop+main actions and resolves it with `wit-parser` | one source of truth [B1] |
| Trust boundary | the linker instantiates a component only with the host interfaces its grants allow; each host function re-checks the grant and stamps `caller`; data crosses as copies, never shared memory | [CM] capability model |
| Packages | `.keyext` from `crates/key-extension-package` (digest, signature metadata) | reuse |
| Third-party packages (developer mode) | the developer flag (`--key-plugin-dev=<folder>`, `KEY_PLUGIN_DEV`) takes WASM package folders as well as JS ones. Each is pinned at its first load: the kernel records its content digest (`packages.pin`, `package-pins.json`) and the host loads it only with it (`--package <dir> --pin <sha256>`). A changed package is refused with a notice until the person trusts the new build (`--key-plugin-repin=<id>`, `KEY_PLUGIN_REPIN`). Signing and a public directory are not planned | install-time pinning (K7) |

Existing `key-extension-*` crates come from the GPUI reader experiment. Reuse
`key-extension-wasm` (runtime limits, worker) and `key-extension-package`; replace
`key-extension-api`'s manifest and `key-extension-host` with `key-plugin-api` and the kernel [Q3].

### 3.3 Sandboxed JS worker

| Aspect | Choice |
|---|---|
| Where | a dedicated Web Worker per plugin, inside a pooled hidden sandboxed renderer (`sandbox: true`, `contextIsolation`, no `nodeIntegration`), never the app window [Q11]; pooling rule below |
| Network | none (CSP `connect-src 'none'`); `key.net.fetch` goes through the kernel's `network` grant |
| API | `@key/plugin` (TS): `key.actions.run`, `key.data`, `key.settings`, `key.events`, `key.log`. Each call is a message on the worker's port; main stamps `caller` and the authority checks it |
| UI | `@key/plugin-ui`: React with a custom reconciler (`react-reconciler`) whose host components are the kit's names; commits become tree patches with `$handler` ids, sent to the shell, which renders them with the design-system components [Ray] |
| Limits | wall time per call; the worker is terminated and the plugin marked over budget on overrun |
| Why not Node | [Ray] runs extensions in Node workers with full access; Key's decision requires sandboxing [U] |

**Risk check: the hidden sandboxed renderer** [Q11]. Measured in M10 (K5) with
`apps/key-office/apps/key/scripts/plugin-runtime/measure.cjs`: Electron 43 on an Apple-silicon
Mac under load (8–15 other jobs), median of 3 runs, each plugin a copy of the Reading Time
example (React, the reconciler and one mounted surface). Memory is macOS's phys_footprint (what
Activity Monitor shows); resident size counts Chromium's shared framework pages and is given
for comparison.

| Risk | Measured | Consequence |
|---|---|---|
| Memory per renderer | **21 MB** footprint (93 MB resident) for a renderer with one plugin | one renderer per plugin: 8 plugins took **161 MB** footprint (742 MB resident) in 8 renderers |
| Memory per pooled plugin | **+3.3 MB** footprint (+3.1 MB resident) per extra plugin; 8 plugins in one renderer: **44 MB** (115 MB resident) | pooling costs about a sixth of the fallback for 8 plugins |
| Startup | cold renderer to its bridge **~140 ms**; first plugin (renderer, worker, 150 KB bundle, ready) **~155 ms**; a further plugin in a warm renderer **16 ms**; mount to first tree **2 ms** | open a tier's renderer on first need, not at app start; the first panel of a session pays once |
| Plugins per renderer | no limit met; memory and shared fate set it | at most 8 plugins per renderer |
| Crash isolation | a worker that exhausts its heap **crashes the whole renderer** (`render-process-gone`, reason `crashed`); a spinning worker is ended at its wall-time budget **without** touching its neighbours; renderers of other tiers are never affected | the pooling rule's re-homing is needed and works: after two crashes the plugin runs alone, its neighbours re-activate on demand, and its next OOM reaches nobody (escape suite) |
| Cross-plugin channels | removed before plugin code loads; the escape suite finds none (below) | the plugin's storage is `key.data` |
| Memory attribution | Chromium has no per-worker heap cap | the monitor shows the renderer total; a plugin whose share is unclear gets its own renderer |

**Escape suite** (`scripts/plugin-runtime/escape.cjs`, gates pooling): 108 checks, **no
escapes**, run against K1's real kernel. Two plugins in one pooled renderer: the attacker cannot
reach the victim's globals, prototypes, storage (IndexedDB, Cache Storage, OPFS, storage
buckets, locks), broadcast channels, nested or shared workers, the pool page (`postMessage`,
`importScripts`), the DOM, Key's renderer, the filesystem, Node or the network (fetch, XHR,
WebSocket, EventSource, WebTransport, WebRTC, dynamic `import()` of web, file, `key-media:`,
`data:` and `blob:` URLs), cannot run code from strings or compile WebAssembly, cannot swap its
frozen `keyPluginHost`, cannot draw into the victim's surfaces, run the victim's actions, read
its settings or any ungranted kernel action. The pool page exposes nothing beyond the same page
without the preload, has no network or file access, and its renderer runs sandboxed, isolated,
hidden and without Node. Webviews load only their own package (no other plugin's files, no
path escapes, no inline script, no network), are their own top window, see only the port API,
and reach the kernel as `plugin:<id>`. So pooling stays; the one-renderer-per-plugin fallback
(`onePerPlugin` in `pool.ts`) is kept for a future failure.

**Pooling rule.**

1. One hidden renderer **per trust tier**: `directory`, `sideloaded` and `development`. Tiers
   never share a process. Each `development` plugin gets a renderer of its own.
2. Inside a tier, each plugin runs in its **own dedicated Worker** (own V8 isolate). The
   bootstrap removes cross-worker channels (above) and freezes the `key` API before importing
   the plugin. Its only channel is its `MessagePort` to main, which stamps the caller.
3. At most **8 plugins per renderer**; the ninth opens another renderer in the same tier.
4. A plugin that crashes or exhausts its renderer **twice in 10 minutes** moves to a renderer of
   its own. Its neighbours restart and re-activate on demand. The quarantine rule
   ([§2.2](#22-plugin-lifecycle-and-manifest)) still applies.
5. A renderer exits 60 s after its last worker unloads.

Isolation stays sound while the escape suite above passes: plugins in one renderer cannot reach
each other through any web API, and the pool page exposes nothing to workers. If it ever fails,
the fallback is one renderer per plugin (`onePerPlugin`), at the memory cost above.

**As built (K5).** Main: `main/plugin-runtime/` (`pool.ts` the rule, `sandbox.ts` the hidden
renderer and its `key-plugin-pool:` scheme, `runtime.ts` the port router, `kernel-bridge.ts` and
`kernel-wiring.ts` the gate and the ledger, `webview.ts`, `dev-loader.ts`, `ipc.ts`). Worker:
`packages/plugin-ui` (`@key/plugin-ui`: kit components, reconciler, tree patches, protocol).
Shell: `renderer/plugin-ui/` (validator, `KitView`, `PluginSurface`, contributions). Example:
`plugins/examples/reading-time`.

**The worker's services (modular closeout).** Every service call runs in the kernel as the
caller `plugin:<id>`; a missing permission is refused there, never in the worker
(`main/plugin-runtime/services.ts`).

| API | What runs |
|---|---|
| `key.data.field.get/list/set/delete`, `key.data.record.get/put/delete/list`, `key.data.query`, `key.data.clearCache` | `plugin.data.*` in the workspace's plugin store ([§2.8](#28-plugin-data)): the manifest's `data` schema and collections, its quota and the hard ceiling past it, revisions. A call is at most 2 MB and a fact 64 KB; errors keep their codes (`quota_exceeded`, `scope_denied`, …) |
| `key.events.on(name, handler)`, `PluginDefinition.events` | the kernel's event log ([§2.5](#25-events-and-hooks)): after `events.wake` main reads the plugin's batch with `events.read` under its own id (only the events its manifest subscribes to and its permissions allow), delivers it to the worker and acknowledges it once the handlers ran (`kernel-wiring.ts`, `eventDrainer`) |
| `PluginDefinition.hooks`, `hook.next/answer/veto` | before-hooks the manifest's `hooks` registers ([§2.5](#25-events-and-hooks)), on par with WASM listeners: the gate's hook runner for the pool's plugins (`connectKernel` → `PluginRuntime.runHook`) sends the operation's value to the worker; a hook without a handler passes it on, an unregistered one is refused unrun; an answer later than the hook's budget (`hooks.begin`) is an `error` the kernel judges, and a worker still busy past its call budget is stopped |
| `PluginDefinition.upgrade(version, value)` | the plugin's own data upgrade ([§2.8](#28-plugin-data)), run by `upgrades.ts` one step at a time |
| `key.events.publish(name, data, workspaceId?)` | `events.publish` with the plugin as source, only under its own `<id>.` prefix |
| `key.net.fetch(url, init?)` | `net.decide` on every hop (HTTPS to a host its `network` permission lists, or HTTP to a loopback port its `localService` permission lists, no `secret` headers, at most 5 redirects, fails closed), then the WASM host's key-safe-http fetch (`net.ts`). The worker itself still has no network |
| `key.settings.get/set` | the kernel's app-wide `plugins.settings.*`, validated against the plugin's settings schema. Values kept in `userData/plugin-settings.json` before are imported once at start; entries the kernel can't take yet stay in the file, which is retired as `.migrated` once empty |

A destructive or `confirm` call (`plugin.data.delete`, any action marked so) is asked in Key's
sheet: `KernelGate` asks, main sends `plugin-ui:confirm` to the focused window, the shell's
`PluginConfirmHost` shows a full-window sheet (plugin, workspace, action; Don't Allow focused, a
destructive answer in red), and the gate decides again with the answer. Closing the window or
quitting answers no. The workspace question stays the native dialog. Example:
`plugins/examples/reading-log` uses every service, every panel location, a view, a column type
and the sheet; `scripts/plugin-surfaces-specimen.cjs` draws it, light and dark.

### 3.4 Sandboxed webviews

| Aspect | Choice |
|---|---|
| Host | an Electron `WebContentsView` inside a shell panel or view, one session partition per plugin |
| Content | package files only, served from `key-plugin://<id>/` [VSC] (`asWebviewUri`) |
| CSP | `default-src 'none'; script-src key-plugin:; style-src key-plugin: 'unsafe-inline'; img-src key-plugin: data:` |
| Bridge | `postMessage` only, to the same router as workers, with the same grants; no preload API beyond it [VSC] webviews |
| Theme | the shell injects the current `--kx-*` token values as a stylesheet so webviews can match |

### Trust boundary, in one table

| Check | Rust | WASM | JS worker | Webview |
|---|---|---|---|---|
| Manifest validation | build | install | install | install |
| Caller stamped by main | in-process registry | `key-plugin-host` | worker port | bridge |
| Grant check on every call | registry (audit only) | host function + authority | authority | authority |
| CPU/time budget | scheduler class only | fuel + epoch | wall time | wall time |
| Memory | process | per-instance limit | worker termination | renderer limit |
| Network | `key-safe-http` | `net` import, host allowlist | none; `key.net` | CSP + `key.net` |

---

## 4. UI

### 4.1 The component kit

Plugins draw with Key's own components: a tree of `Node {component, key, props, children, slots}`
with handler props as `{"$handler": id}` [U] [Ray]. No HTML, no CSS. The kit (version 0.1, table
`COMPONENTS` in [`ui.rs`](../../crates/key-plugin-api/src/ui.rs)) maps each entry to one
design-system component, so plugins inherit [UIS] spacing, rows, focus and states for free:

| Group | Components (props; slots) |
|---|---|
| Layout | `Stack` (direction, gap, align), `Section` (title, footer; `accessory`), `Form` (onSubmit), `FieldRow` (label, explanation; `control`), `Toolbar`, `Divider` |
| Content | `Text` (text, style, tone, lines, selectable), `Markdown`, `Code`, `Icon`, `Image` (package path or item thumbnail), `Badge` |
| Controls | `Button` (title, icon, variant, disabled, onPress or `action`), `IconButton`, `TextField`, `SearchField`, `TextArea`, `Checkbox`, `Switch`, `Select`, `Segmented` |
| Collections | `List` (selection, onSelect, onOpen, emptyTitle), `ListRow` (title, subtitle, icon, onPress; `trailing`), `ItemRow` (itemId: Key draws the item as everywhere else) |
| States | `EmptyState` (title, message, icon; `actions`), `Progress`, `Spinner` |

`Button.action` runs a catalogue action directly, so simple panels need no handler round trip.
The kit grows by minor versions; a tree naming an unknown component fails validation, never
renders raw.

### 4.2 Themes

A theme is token values plus named component slots, never arbitrary CSS [U].

| Part | Rule |
|---|---|
| Tokens | `kx-*` names from `native.css` (`kx-bg`, `kx-text-2`, `kx-accent`, `kx-sidebar-tint`, …) mapped to plain values: hex, `rgb()`, `hsl()`, `oklch()`, lengths, numbers. Unset tokens inherit Key's theme. `valid_theme_value` refuses `;`, braces, `url(`, `var(`, `calc(`, `@` |
| Slots | every slot has a rule in `renderer/theme/theme.css` (a key-plugin-api test checks it): `window`, `sidebar`, `sidebar.row.selected`, `tabBar`, `tab.active`, `toolbar`, `list.row.selected`, `inspector`, `menu`, `menu.item.highlighted`, `sheet`, `popover`, `button.primary`, `field`, `badge`, `statusBar`, `reader.canvas`, `reader.toolbar`, `note.page`, `palette`; properties `background`, `foreground`, `secondary`, `border`, `radius`, `shadow`, `material`, valued by token reference or plain value |
| Fonts | `fonts[] {role, family, files}` sets the `ui`, `display`, `serif` and `mono` roles (`--kx-font`, `--kx-font-display`, `--kx-font-serif`, `--kx-font-mono`). Files come only from the plugin package (`.woff2`, `.otf`, `.ttf`, weights 100–900, italic flag). With no files the family is a font package's (below) when a plugin that is on contributes it, else a font installed on this Mac, else Key's font is used. Never a remote URL: themes never fetch at runtime; `kx-font*` tokens cannot be set through `tokens` [Q8] |
| Font packages | `contributes.fonts[] {family, roles, files, license}`: font files a plugin ships, 1 to 16 faces (one per weight and style), an SPDX licence, the roles Settings offers it for (empty: all). Installed with the package: when the kernel loads it, every file is checked (inside the package, a real TrueType, OpenType or WOFF2 font, under 16 MB) and copied into Key's font store (`<data>/fonts/<sha256>.<ext>`); main serves only that verified copy (`key-media://theme-fonts/…`), and a copy whose hash changed is not used. A theme of any plugin may name the family; it is offered while its plugin is on (`crates/key-kernel/src/fonts.rs`) |
| Fonts the person picks | Settings › Appearance › Fonts sets a family per role over the theme's: a font package's, or one installed on this Mac (the kernel lists them through `NSFontManager`). Kept in `plugins.json` (`appearance.fonts`), checked by `themes.choose {fonts: {role: family or null}}`; a family that goes away falls back to the theme's with a note (`fontProblems`). Every monospace text in Key reads `--kx-font-mono` (`check:ui-standards` refuses other stacks) |
| Pairs | a theme ships `light` and `dark` entries with one title; System follows macOS |
| Modes | optional `modes[] {id, name, description, light, dark, flags}` on one entry of the pair; the first is the default, and a theme without modes has one, `default`. `light`/`dark` override tokens per appearance: any themable token, plus the metric tokens only a mode sets (`MODE_TOKENS`: type sizes, `kx-control-h*`, `kx-row-h*` incl. `kx-row-h-library`, `kx-sidebar-row-h`, `kx-header-h`, `kx-gutter`, `kx-gutter-list`, `kx-toolbar-gap`, `kx-badge-w/h/glyph` up to 200px, and `kx-weight-title`/`kx-weight-view` 100–900). Metric tokens apply to both appearances. `flags` switch drawn treatments: `filledBadges`, `solidCapsules`, `filledSelection`, `heavyTitles` (root attributes `data-kx-badges`, `data-kx-capsules`, `data-kx-selection`, `data-kx-titles`). Validation is the theme's: plain values only, known tokens only, ids `[a-z0-9-]{1,32}`, at most 8 modes, and WCAG AA per mode and appearance (a mode may not break a pair its theme holds) |
| Layouts | optional `layouts[] {id, name, description, layout}` on one entry of the pair: shell layout presets offered beside Key's own (`classic`, `activity-bar`, `vertical-tabs`, `focus`, `compact`, `crates/key-plugin-api/src/key-layouts.json`). `layout` is a patch of closed sets only (`layout.rs`): `sidebar` left/right/hidden, `tabs` top/side, `narrowTabs`, `activityBar` left/right/off, `tabStyle` attached/floating/compact, `inspector` left/right, `panels` left/right/bottom, `statusBar`, `titleBar` regular/compact, `inset` and `rounding` none/small/medium/large (steps of `--kx-space-*` and `--kx-radius-*`, never pixels). A mode may suggest a layout (`modes[].layout`, one of the theme's or Key's; Dense suggests `compact`), which applies while the person's layout is Automatic. Ids `[a-z0-9-]{1,32}`, not one of Key's, at most 8 |
| Density | the person's Compact/Regular/Comfortable applies on top of the mode: the kernel compiles each height the mode sets (or Key's own) moved by the density's step, floored (`theme::density_tokens`). Every fixed row, control and header height in the shell and the plugins' UI reads those tokens, and virtualised lists measure their rows from them (`useTokenPx`) |
| Key's own theme | built in, with the modes Default (direction F) and Dense (direction E) from `crates/key-plugin-api/src/key-modes.json`, checked by the same contract; an accent (`KEY_ACCENTS`: Key teal by default, Leaf green, Blue, Indigo, Orange, Pink, Graphite, each AA in every mode) and the kind badge choice (the mode's, tinted or filled). A plugin theme keeps its own accent |
| Document content | never re-themed (`apps/key-office/CLAUDE.md` rule 3): PDF pages, user colours, highlights, exports |
| Shell side | the shell compiles a theme to the three `native.css` blocks' custom properties plus slot variables (`--kx-slot-sidebar-background`) that shell components read, then the chosen mode's tokens and heights (and Key's accent); no selector is ever plugin-controlled. Every Key window and the browser add-on (colours only) switch modes live, as they switch themes |

### 4.3 How core and app plugins contribute UI

First-party plugins use the same contribution points with `UiSource::Native` (a React component
in the renderer bundle). The shell owns every frame: the sidebar, inspector, tab strip, menus,
Share popover and Settings render the union of contributions, ordered and filtered by `when`. So
B1 item 18 ("consolidate duplicate controls") becomes: each duplicated control is one shell
surface fed by contributions, and the consolidated component is a kit component
([§11](#11-migration-plan-after-b1), M4).

A sandboxed plugin's declared UI lands in the same frames (`renderer/plugin-ui/register.tsx`):

| Contribution | Where it shows |
|---|---|
| `panels` at `sidebar` | a section among the sidebar's, under a title that folds it (kept per panel) |
| `panels` at `inspector` | stacked under the inspector's card; showing one opens the inspector |
| `panels` at `drawer` | across the bottom of the content, resizable |
| `panels` at `agentSidebar` | at the content's edge, as before |
| `views` | a sidebar row and an "Open …" palette entry, both opening the view in the window |
| `columnTypes` | the database view's type menu; the cell is the plugin's surface, the editor commits with `useCommitValue` |

Panels other than the sidebar's have a Hide button and a Show/Hide palette entry; their open
state is one per window. `ItemRow` names any item by its link (`key://note/<id>`, a bare id is
a source) and `Image src="item:<link>"` draws its thumbnail; the shell reads and draws both, only
for a plugin with a required `itemsRead`, and the plugin never receives what was read
(`plugin-ui/items.ts`).

---

## 5. Browser add-on

Declarative contributions only, never remote code [U] [MV3]. The add-on implements a fixed set of
page capabilities; plugins request them per site; their site logic runs in Key as WASM.

| Capability | Returns or does | Existing code |
|---|---|---|
| `readMetadata` | URL, title, `<meta>`, JSON-LD, COinS, `citation_*` | `content.js` clip |
| `readSelection` | text with a text-quote anchor | `clipInput` selection anchor (`extension-api.ts`) |
| `readDocument` | sanitized, bounded HTML (no scripts, no form values) | clip `html` (8 MB cap) |
| `detectIdentifiers` | DOIs, ISBNs, arXiv, PubMed ids | `citation-links.js` |
| `clip` | save page, selection, PDF, image, video or link | `ExtensionApi.clip` |
| `fetchPdf` | fetch through the browser session | `bridge.ts` jobs |
| `readCaptions` | a video's captions, read in the page's own context by the add-on's readers (YouTube's tracks or transcript panel, Vimeo's tracks, TED's transcript, `<track>` files): `{provider, text, format, via, language, label, autoGenerated, tracks}` with the raw text as `youtube-json3`, `segments`, `ted`, `webvtt` or `srt`; `{provider, none: true}` or `{provider, error}` otherwise; `tracks` is the page's `<track>` list | `captions-page.js`, `contributions.js` `captionResult` |
| `annotate` | draw Key highlights over the page | `web-highlight-markers.ts` |
| `editorCitations` | `capture`, `insert`, `scan`, `reveal`, `refresh`, `bibliography` | `panel-protocol.js` (wave/a10-extension) |
| `badge` | toolbar badge or notice | `chrome.action` badge |

| Contribution (`contributes.browser`) | The add-on does |
|---|---|
| `sites[] {matches, capabilities, extractor}` | on matching pages, runs only those capabilities and posts results to Key; Key runs `extractor` (WASM) |
| `pageActions[] {placement: panel/contextMenu/toolbar, action, matches}` | shows an entry; clicking runs the Key action with the allowed capability results |
| `panelSections[] {matches, render}` | asks Key for a kit tree and draws it with the add-on's built-in kit renderer (the side panel already renders Key's own UI) |

**Delivery.** Contributions travel as JSON over the paired bridge (`127.0.0.1:47615`, token per
browser). The add-on interprets them; it never evaluates strings as code, so the Web Store
package stays complete as reviewed [MV3]. **Grants** are per plugin and per site: the first use
on a site asks in Key, not in the browser.

**Flow, Springer example** ([`examples/springer-extractor`](plugin-interfaces/examples/springer-extractor)):
page loads → the add-on matches `https://link.springer.com/*` → runs `readMetadata`,
`detectIdentifiers`, `readDocument` → posts a `page-snapshot` to Key → the authority checks the
grant → `key-plugin-host` runs `extract` → proposals enter the `metadata.extractors` chain and
the `metadata.merge` hook → the panel shows Save with complete metadata.

---

## 6. Worked examples

| Example | Shows | Files |
|---|---|---|
| Attach as Email | context-menu entries with when-conditions; a share target; a settings page; JS worker calling three actions; file handles instead of paths | [`manifest.json`](plugin-interfaces/examples/attach-email/manifest.json), [`worker.tsx`](plugin-interfaces/examples/attach-email/worker.tsx) |
| Paper theme | declarative light/dark tokens and slots | [`manifest.json`](plugin-interfaces/examples/paper-theme/manifest.json) |
| Springer Link metadata | WASM extractor; `chain` seam provider; browser site rule; secret placement without reading the key | [`manifest.json`](plugin-interfaces/examples/springer-extractor/manifest.json), [`extractor.rs`](plugin-interfaces/examples/springer-extractor/extractor.rs) |
| Replications | every manifest section ([§2.2](#22-plugin-lifecycle-and-manifest)) | [`manifest.json`](plugin-interfaces/examples/replications/manifest.json) |

**Attach as Email, step by step.** Right-click a source with a file: the shell evaluates
`item.kind == 'source' && item.hasFile && selection.count <= 1` locally, so the entry appears
without loading the plugin. Choosing it activates the worker and runs
`com.example.attach-email.compose {workspaceId, ids}`. The worker reads the sources
(`library.source.get`), formats references (`cite.reference.format`) and calls the kernel's mail
service `os.mail.compose {subject, body, attachments: [{itemId, file: "primary"}]}` behind the
`os {services: [mail, share]}` grant. The kernel (Rust, `NSSharingService` `composeEmail`)
resolves the file handles, copies the files into a share folder and starts the message in the
user's mail app; the plugin never sees a path. With no mail app configured the service answers
`target_unavailable` and the plugin falls back to `os.share.show`. The feature is a plugin; the
OS interface is the kernel's [Q12]. The share target puts "Email with Attachment" in the Share
popover with the same action.

**Paper theme.** Declarative; nothing runs. Choosing "Paper" in Appearance applies the light or
dark entry; unset tokens keep Key's values; PDF pages and highlights keep their colours. Its
reading font, Literata, ships in the package (`fonts/*.woff2`); its display font, New York, is a
system font [Q8].

---

## 7. API versioning and stability

| Rule | Detail |
|---|---|
| One API version | the plugin API (manifest schema, WIT packages, `@key/plugin`, the kit) is semver `MAJOR.MINOR.PATCH`; manifests declare `keyApi: "^0.1"` [U] |
| Before 1.0 | minor versions may break; only first-party and development plugins load |
| Stability per action | `stable`, `preview` (may change in a minor), `internal` (not visible to third parties, API or MCP) |
| Deprecation window | a removed or renamed stable action, hook, event, context key or kit component stays as an alias for two minor releases and at least six months; the monitor flags plugins that call deprecated names |
| Catalogue version | the register keeps B1's `version: 1` envelope; breaking a schema bumps the action (`library.source.update` → alias + new shape), not the whole catalogue |
| Generated artefacts | JSON Schema (`schema::plugin_schema`), TS types (checked by `check.mjs`), WIT (`wit::catalogue_wit`) are produced from Rust; drift fails tests |

### Naming review of B1's actions

Done before the first external plugin and before B2 ships names to clients [U]. Rules:

1. **The namespace names the owning plugin, not the process.** `library.*` today holds databases,
   notes, fill, formulas, metadata and settings because they run in `key-desktop-host`.
2. `<namespace>.<noun>.<verb>`, **nouns singular**, segments lowerCamelCase.
3. Verbs from one list: `get`, `list`, `search`, `create`, `update`, `delete`, `trash`, `restore`,
   `apply`, `preview`, `run`, `start`, `pause`, `resume`, `cancel`, `open`, `close`, `focus`,
   `reveal`, `move`, `import`, `export`, `format`, `check`, and `set<Field>` for one-field writes.
4. **Reads do not mutate.** A read with a side effect is split or renamed.
5. **No provider names** in action names (OpenAlex is one provider of a seam).
6. **One verb for batches:** actions take `ids`; no `…Many` twins.

Proposed renames (old names stay as aliases for the deprecation window):

| Old | New | Rule |
|---|---|---|
| `library.note.*` | `note.*` | 1 |
| `library.database.*` | `database.*` | 1 |
| `library.database.formulaCheck`, `.formulaPreview`, `library.formula.*` | `database.formula.check`, `.preview`, `.evaluate`, `.analyze`, `.status`, `.catalog`, `.prompt`, `.parseAnswer` (was `fromAnswer`), `.format` (was `print`) | 1, 3 |
| `library.database.residency` | `scheduler.residency.set` | 1 (sealed scheduler) |
| `library.fill.*`, `library.propertyFill.*`, `workspace.fill.*` | `fill.*`: `fill.recipe.*`, `fill.run.*`, `fill.cell.*`, `fill.property.*`, and `fill.driver.start/pause/resume/cancel/active` | 1 |
| `library.fill.marks`, `.againIds` (mutate while reading) | `fill.provenance.sync` + read-only `fill.marks.get`, `fill.cell.stale` | 4 (behaviour split, later) |
| `library.metadata.preview/apply/addPublished` | `metadata.preview`, `metadata.apply`, `metadata.published.add` | 1 |
| `library.retractions.*` | `metadata.retraction.list/check/dismiss/markSeen` | 1, 2 |
| `library.openalex.extra` | `metadata.citationsByYear.get` | 5 |
| `library.source.enrich`, `.refresh`, `library.person.refresh`, `library.venue.refresh` | `metadata.enrich`, `metadata.metrics.get`, `metadata.person.refresh`, `metadata.venue.refresh` | 1 |
| `library.index.*` | `search.index.status/control/prioritize` | 1 |
| `library.analysis.options`, `library.source.analysis/markdown/reanalyze` | `search.analysis.options/get/markdown/rerun` | 1 |
| `library.history.*` | `history.undo/redo/list` | 1 (kernel store) |
| `library.settings.get/update` | `workspace.settings.get/update` | 1 |
| `library.ui.get/set` | `workspace.uiState.get/set` | 1 |
| `library.highlights.list` | `annotation.highlight.list` | 1 |
| `library.links.*` | `link.get`, `link.targets`, `link.highlightUses` | 1 |
| `library.tags.*`, `library.tag.get` | `library.tag.list` (was `index`), `.suggest`, `.plan`, `.apply`, `.get`, `.previewConversion` (was `convertDefaults`, a read) | 2, 4 |
| `library.properties.*` | `library.property.list/save/rename/delete/options`, `library.property.option.rename` | 2 |
| `library.people.*`, `library.person.get` | `library.person.get`, `library.person.merge`, `library.person.merge.suggestions`, `library.person.merge.dismiss` | 2 |
| `library.projects.*`, `library.records.*`, `library.versions.*`, `library.duplicates.*` | `library.project.*`, `library.record.*`, `library.version.*`, `library.duplicate.list/summary/markDistinct` | 2 |
| `library.collection.membership`, `library.projects.membership` | `library.collection.setMembership`, `library.project.setMembership` | 3 |
| `library.related.list/link`, `library.relations.map/centers` | `library.relation.list/link/map/centers` | 2 |
| `library.facets`, `library.summary` | `library.source.facets`, `library.summary.get` | 2, 3 |
| `library.source.update` (one id) + `library.source.edit` (ids) | `library.source.update {ids}` | 6 |
| `library.documents.page/processing`, `library.source.setRemoved/setLabels/updateMetadata/purge` (all keyed by document hash) | `library.document.list`, `.setProcessing`, `.setRemoved`, `.setLabels`, `.update`, `.delete` | 2 (they act on documents, not sources) |
| `library.source.setProperty` | `library.property.setValue` | 2 |
| `ui.sidebar.width`, `ui.inspector.width`, `ui.pane.title` | `ui.sidebar.setWidth`, `ui.inspector.setWidth`, `ui.pane.setTitle` | 3 |
| `ui.pane.history` | `ui.pane.navigate` | 3 |
| `ui.tab.splitRight` | `ui.tab.split {direction: "right"}` | 6 |
| `ui.source.open`, `ui.content.open` | `ui.tab.open {target}` | 6 |
| `ui.reader.reveal` | `pdf.reveal` | 1 |
| `workspace.info` | `workspace.get` | 3 |
| Office `document.*`, `text.*`, `slide.*`, `style.apply` | `office.document.*`, `office.text.*`, `office.slide.*`, `office.style.apply` | 1 |
| Office `citations.*` | `office.citation.insert/list/update/remove/convert`, `office.bibliography.insert`, `office.citation.data.get/set`, `office.citation.adoptKeyFormat`, `office.citation.format.set`, `office.citation.field`, `office.citation.read` | 1, 2 |

Unchanged: `library.source.get/list/search/create/trash/delete/tag/selection/graph`,
`library.collection.*`, `library.merge.*`, `ui.tab.*` (except above), `ui.group.*`,
`ui.context`, `ui.selection.set`, `ui.window.focus`, `ui.overlay.*`, `workspace.rename`,
`workspace.appearance.set`.

---

## 8. B2, B3 and key-agent as app plugins

None changes its contract; each becomes a manifest whose contributions and grants the kernel
knows, so it can be switched off and appears in the monitor.

| | `org.key.api` (B2) | `org.key.cli` (B3) | `org.key.agent` (C) |
|---|---|---|---|
| Runs | HTTP + MCP server in main | `key` binary; a client of `org.key.api` | headless engine process + UI |
| Contributes | `settings` (Local API page: port, tokens), `statusItems` (server on) | nothing in the app; its token appears under API clients | `panels` (`agentSidebar`), `views` (agent window), `settings`, `keybindings` |
| Consumes | the action register, events | `org.key.api` over HTTP | the action register (tools), `ai.models`, `ui.context` |
| External identity | each token is a **caller** `client:<id>` with grants from the same permission model (read-only = no `mutates` actions; per-workspace limits = per-workspace grants) | as B2 | each session is `agent:<session>`; approvals map to per-call grants |
| Tool list | MCP tools = register actions visible to the client's grants, with `destructiveHint` from `destructive` | — | C's pure context→tool-set function, now filtered by when-conditions and the agent's grants |
| Scheduling | `resident` while the server is on (user turns it on, [B2] "no implicit server") | — | `resident` while a session runs |

Consequence: grants, the audit log and the monitor cover external clients and the agent with
no second permission system.

---

## 9. The directory

Designed for, parked [U]: public submission, review and signing. What packages carry now
(`distribution` in the manifest, [`manifest.rs`](../../crates/key-plugin-api/src/manifest.rs)):

| Field | Purpose | Now |
|---|---|---|
| `version`, `keyApi`, `minKeyVersion` | compatibility; the plugin manager refuses mismatches | enforced |
| `channel` | `development` (folder, developer mode), `sideloaded` (file), `directory` | first two only |
| `contentDigest` | SHA-256 over canonical package contents (`key-extension-package`) | enforced on install |
| `signature {algorithm, keyId, value}` | verified by sealed `kernel.updates` | parked; unsigned sideloads ask for confirmation |
| `homepage`, `repository`, `icon`, `categories` | listing | shown in Settings |

Third-party plugins stay off until the user turns on [Q10] "Allow plugins from other developers" in
Settings › Plugins ([Obs] restricted mode).

**Sideloading (M2).** Settings › Plugins › *Install Plugin…* (and the palette's *Install Plugin…*)
opens the open panel (`os.dialog.open`) for a package folder, then the install sheet
(`PluginInstallSheet.tsx`) lists what the plugin asks for, each permission with its reason, from
the kernel's dry run. *Install* runs `plugin.install {path, dryRun?}` (the person only; every other
caller is refused): the kernel checks the manifest (valid, `user` layer, not `org.key.*`, not
installed yet), the files (its entry or component present, no links, at most 2,000 files and
64 MB), copies the package into `<data-dir>/installed-plugins/<id>/` and adds it turned off. Key
loads that folder's packages at every start (`key-kernel-host`; main runs their JS in the
`sideloaded` tier and pins WASM ones as developer packages); the person turns one on in the list.
`plugin.uninstall` removes the copy, never the folder the person chose. Developer mode
(`--key-plugin-dev`) is unchanged. The sheet says first that the package is unsigned ("Key can't
confirm who made this plugin: it isn't signed."), then what it may do in plain words
(`plugin-permissions.ts` describes every permission kind).

The install records the copy's SHA-256 (`install::package_digest`: each file's package-relative
path, a zero byte, its length and its content, in path order; `installed-digests.json`). Key
checks it at every start and when the person turns the plugin on, and main asks
(`plugins.verifyInstalled`) before it reads the package's code: a package whose files changed
since is not loaded, stays listed turned off, and Settings › Plugins says "<name> changed on disk
since it was installed, so Key did not load it. Install it again to use it." (`blocked` in
`plugins.list`). Not yet: signatures and updates of an installed plugin (uninstall, then install
the new copy).

---

## 10. Settings › Plugins

[Obs]'s split, in Key's Settings structure [UIS]: **Core** and **App** sections list first-party
plugins with a switch each (kernel and shell are not listed); **Installed** lists user plugins
with switch, permissions, settings and uninstall; **Activity** is the monitor
([§2.10](#210-activity-monitor)); **Providers** lists `single` seams with a pop-up to choose the
provider (`pdf.renderer: Key PDF (PDFium)`).

---

## 11. Migration plan after B1

Ordered; each step ships alone and keeps B1's zero-pixel gate for UI it touches.

| Step | Work | Risk | Mitigation |
|---|---|---|---|
| M0 | Land `key-plugin-api` 0.1 as the contract (questions decided, [§13](#13-decisions-on-the-open-questions)) | churn after review | it is a standalone crate; nothing depends on it yet |
| M1 | Naming review: rename with aliases in the register, before B2 publishes names | B1/B2/C code and tests reference old names | aliases keep old names working; one mechanical commit per namespace |
| M2 | Register: owner per spec, route by owner/target, reversible registration, `caller` stamping, `destructive` | routing regressions in `main/actions.ts` | B1's routing tests (`actions-routing.test.ts`) plus owner-routing cases first |
| M3 | Layer map (`docs/architecture/layers.json` from [§1](#every-current-area-mapped)) and **layer lint**: TS import graph (`tools/check-layers.mjs`) and `cargo metadata` deps; kernel imports nothing above, shell imports no plugin, plugins import no plugin internals | many existing violations | warn-only with a committed baseline that may only shrink (ratchet), then error |
| M4 | **B1 item 18 redefined:** shell contribution points for menus, keybindings, share targets, panels, inspector sections, settings pages, status items; first-party features re-registered as `Native` contributions; duplicated controls become one shell surface + kit component | visual change | B1 baselines and `specimen:diff`, zero changed pixels |
| M5 | **B1 item 19 redefined:** coverage = every action, command and component owned by exactly one manifest; manifests for every row of [§1](#every-current-area-mapped); plugin manager and Settings › Plugins; switch off app plugins first (feeds, canvas, review) | hidden cross-area imports break when disabled | the lint from M3; disabling tests per app plugin |
| M6 | Event bus: durable events from the journal with declared filters; `HOOKS` dispatched by kernel and core plugins; `actions-events.ts` and host events move onto it | ordering and duplicate delivery | cursors; idempotent handlers; B2's event-ordering contract tests |
| M7 | Scheduler: plugin-aware ledger over key-store classes; residency unified; activity monitor read-only | starvation or latency regressions | existing priority tests (`actions-priority.test.ts`, `viewer-residency.test.ts`); shares default equal |
| M8 | Plugin data tables and indexes (one key-store migration); export/sync with items; uninstall sheet | migration on large libraries | additive tables only; no core table changes [U] |
| M9 | `key-kernel-host` authority with the `os.*` services and the Keychain moved from main [Q12], and `key-plugin-host` (reuse `key-extension-wasm`, `key-extension-package`); move one site extractor from `web_meta/` to WASM; add-on declarative contributions | add-on update must ship to stores | the capability set equals features the add-on already has; contributions are data |
| M10 | JS worker runtime (pooled renderers, [§3.3](#33-sandboxed-js-worker)) and `@key/plugin-ui` reconciler; webviews last | sandbox escapes; shared-fate crashes | Electron sandbox + CSP; no preload API beyond the port; the escape-test suite gates pooling |
| M11 | Re-home B2, B3 and key-agent as app plugins; external tokens and agent sessions become callers with grants | auth regressions | B2's token-scope contract tests unchanged |
| M12 | Developer mode, sideloading, first third-party plugins on `keyApi ^0.x` | API churn | stability levels; deprecation window |

---

## 12. Interface sketches

| Artefact | Path | Checked by |
|---|---|---|
| Rust types: `Manifest`, `Contributions`, `SeamProvision`/`SeamUse`, `HookRegistration`/`EventSubscription`, `Permission`, `DataDeclaration`/`PluginRecord`, `SchedulerRequest`, `When`, kit `Node` | [`crates/key-plugin-api`](../../crates/key-plugin-api) | `cargo test` (unit + `tests/contract.rs`) |
| JSON Schema | [`schema/key-plugin.schema.json`](plugin-interfaces/schema/key-plugin.schema.json) | test fails when stale (`KEY_PLUGIN_API_BLESS=1 cargo test` rewrites) |
| TS types | [`ts/src/index.ts`](plugin-interfaces/ts/src/index.ts) | `node docs/architecture/plugin-interfaces/ts/check.mjs` (examples against schema with ajv; TS shapes against schema `$defs`) and `tsc -p docs/architecture/plugin-interfaces/ts` |
| WIT | [`wit/key-plugin.wit`](plugin-interfaces/wit/key-plugin.wit); catalogue WIT from `wit::catalogue_wit` | resolved by `wit-parser` in tests |
| Examples | [`examples/`](plugin-interfaces/examples) | validated by Rust and by ajv |

---

## 13. Decisions on the open questions

The user answered on 2026-11-30. No question is open.

| # | Question | Decision | Recorded in |
|---|---|---|---|
| Q1 | Two new supervised Rust processes (`key-kernel-host`, `key-plugin-host`)? | **Accepted** | [§2.1](#21-where-it-runs) |
| Q2 | Layers for the areas the original decisions did not name (†) | **Accepted** as marked | [§1](#every-current-area-mapped) |
| Q3 | Reuse `key-extension-wasm` and `-package`; retire `-api` and `-host` | **Accepted** | [§3.2](#32-wasm-components), M9 |
| Q4 | The rename list, before B2 publishes names | **Accepted**, with aliases | [§7](#naming-review-of-b1s-actions), M1 |
| Q5 | Sandboxed waterfall listeners are "before" listeners | **Accepted** | [§2.5](#25-events-and-hooks) |
| Q6 | Undo and history not interceptable | **Accepted**: undo and history are a sealed seam, `kernel.history`; plugins observe `history.changed` | [§2.3](#23-services-and-seams), [§2.4](#24-the-action-register); `SEAMS`, `EVENTS` |
| Q7 | Per-call time and per-instance memory limits | **Accepted**: safety limits the user can raise per plugin, not resource caps | [§2.9](#29-scheduler), [§2.10](#210-activity-monitor) |
| Q8 | Fonts in themes | **Changed**: themes set fonts now, from package files or installed system fonts only, never remote URLs | [§4.2](#42-themes); `ThemeFont`, `FontFile`, `FontRole`; validation and `theme_fonts_come_from_the_package_or_the_system_only`; Paper example |
| Q9 | Local-only plugin data | **Accepted**: only rebuildable cache data stays local (scope renamed `device` → `cache`); everything else syncs and exports with its item | [§2.8](#28-plugin-data); `DataScope::Cache` |
| Q10 | Third-party plugins off until allowed | **Accepted** | [§9](#9-the-directory) |
| Q11 | JS worker sandbox | **Hidden sandboxed renderer**, provided it causes no issues: risk check and pooling rule (one renderer per trust tier, one isolated worker per plugin, at most 8 per renderer, eviction to a private renderer after two crashes), with one renderer per plugin as the fallback | [§3.3](#33-sandboxed-js-worker), M10 |
| Q12 | Mail compose and other native interfaces | **Changed**: every native OS interface is a kernel service in Rust behind an `os.*` seam and the `os` permission (share sheet, mail compose, notifications, file and folder dialogs, open-with and reveal, drag-out, system services; the Keychain is `kernel.secrets`). Features that use them are plugins | [§2.11](#211-native-os-services), [§6](#6-worked-examples); `Permission::Os`, `OsService`, `os.*` in `SEAMS`; Attach as Email example |
| Q13 | Data grants per workspace | **Accepted**: asked once per workspace, "All workspaces" offered | [§2.7](#27-permissions-and-grants) |
| Q14 | Replacing a core plugin's UI only via kit trees or webviews | **Accepted** | [§2.3](#23-services-and-seams), [§3.4](#34-sandboxed-webviews) |
| Q15 | Should any `os.*` seam be sealed? | **Sealed: `os.dialogs` and `os.dragOut`** (callable with permission, never provided or intercepted, since a replacement would see every file the user picks or drags). Sharing, mail, notifications, open-with and reveal, and system services stay replaceable | [§2.3](#23-services-and-seams), [§2.11](#211-native-os-services); sealed in `SEAMS` and `SEALED_SEAMS`; `file_dialogs_and_drag_out_are_sealed_others_replaceable` |
