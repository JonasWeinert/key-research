# Plugin packages

Phase 2b of the kernel program ([kernel.md](../program/kernel.md)) rebuilds Key as a kernel, a
shell and plugin packages. This is the convention every area's move follows. `org.key.feeds`
moved first and is the worked example; copy it.

## 1. What a package is

A first-party package is a folder `plugins/<id>/`, named for the plugin id, with:

```text
plugins/org.key.feeds/
  manifest.json            the plugin's manifest; its typed actions' specs live only here
  crates/key-feeds/        its Rust: engine, data, the actions' handlers, registration
  ui/index.tsx             its renderer half: contributions and seams only
  ui/…                     its components, styles, and api.ts (types other plugins may import)
  main/plugin.ts           its main-process half, if any: presenters and wiring, nothing else
  tests/                   its TS tests (vitest) and host.rs (Rust tests over a host's seams)
```

Everything in the folder belongs to the plugin: the ownership check and the layer lint give it
the folder without listing paths (`scripts/ownership.mjs`, `packageDirs`). Areas not moved yet
keep their manifests in `plugins/first-party/*.json`. Every loader reads both: the kernel
(`Registry::load_dir` takes `first-party/` and its `org.key.*/manifest.json` siblings), the
host ledger's build script (`key-scheduler/build.rs`), the renderer
(`contributions/plugin-manifests.ts`), the ownership check and the packaged app
(`package.json` copies `plugins/first-party/*.json` and `plugins/org.key.*/manifest.json`).

## 2. The manifest

| Field | In a package |
|---|---|
| `runtime` | `{"kind": "rust", "crate": "<crate>"}` when it has Rust; the crate is at `crates/<crate>` |
| `contributes.actions` | every typed action, with its full `params` and `result` schema. The kernel takes their facts (`mutates`, `destructive`) and routes them to the workspace's desktop host (`Register::declare_native`); the host lists them in its catalogue and checks parameters against them (`key-plugin`); API, MCP, CLI and agent callers see them like any other action. Names are short and namespaced (`feeds.subscribe`), like `fill.*` and `note.*` |
| `contributes.actions[].target` | `"main"` for an action the package's `main/plugin.ts` runs (work only the app can do, such as asking the AI service); the kernel routes it to main, main checks its closed parameters against the manifest and lists it in its catalogue (§5). Default: the desktop host |
| `contributes.actions[].scope` | `"app"` for an action about the whole app rather than one workspace (the agent's threads, the bridge's pairings, the syncs over every workspace); default `"workspace"`. An app action takes no `workspaceId`: the kernel (`register::Facts::app_scope`, `policy::decide_granted`) skips the workspace checks for it (the grant's workspaces, the request's workspace against the parameters', a third-party plugin's workspace question) and still applies the caller's action grants, read-only, `personOnly` and the plugin-off refusal; main's `MainPlugins.runAction` asks a workspace action for one workspace and an app action for none. Over the API and MCP a request still names its workspace (the connection's, checked against the grant before the call is decided); an app action ignores it, and MCP fills in no `workspaceId` for it since its schema has none. Published in `docs/api/catalogue.json` as `scope`. Tests: key-kernel `tests/app_scope.rs`, main `app-plugins-scope.test.ts` |
| `owns.actions` | `["<namespace>.*"]`, so the kernel refuses them by name while the plugin is off |
| `owns.crates` | the package's crates |
| `scheduling.jobs` | anything that ran on a timer: `{id, action, everySecs, class}` running one of its own actions (first-party plugins may name an action they own in Key's catalogue, `owns.actions`). Needs the `background` permission. Main asks the ledger again when the next job is due. While the person uses the Mac a due job waits a grace (half its period, at least a minute); `grace: "period"` opts in to one period (a job under a minute that keeps its pace) and, first party only, `grace: "none"` runs it when due like a timer. `scope: "app"` runs it once (a main-side action that looks after every workspace) instead of in each running workspace. A job's action may answer `{ nextRunInMs }` to set its own pace for the next run (1 s to a week), and the plugin may ask to run its own job now (`scheduler.job.run {job}`, for example when a window gets focus). The activity monitor shows each job's cadence, last run and next run |
| `scheduling.commands` | first party: how the desktop host schedules the host commands the crate answers and what the kernel announces after them, `{command, class?, slow?, changesSources?, keepsGeneration?, immediate?, notices?, followSharedFiles?}`. `command` is an exact name, or a family prefix ending in `_` (as `register!`'s) for the commands no entry names: an exact entry wins, then the longest prefix (`review_` gives every review write its `review-changed`; `store_zotero_` makes Zotero's commands slow, with `store_zotero_status` and the other quick ones listed). Class default foreground. `keepsGeneration`: changes nothing views read, or announces its own changes, so the change generation stays. `immediate`: answered at once, ahead of the queue, as a cancel is (`backend.rs` `immediate()` dispatches it through `Plugins`). `notices`: in order, each `{channel, payload?, when?}`: `payload` maps a field to paths whose first present, non-null value it takes (`args.reviewId`, `result.id`, `args.snapshot.definition.0`, `command`), after `workspaceId`, which every payload carries; no `payload` is a bare notice (`library-changed`); `when: {path, equals?}` holds when the value is truthy or equals `equals` (a `*` segment: any item of a list). `followSharedFiles`: open readers of a linked pair's shared file follow. The host's priority table, the bridge's slow lane and quick list (and its fallback before the table arrives), source-change refreshes, the change generation, immediate answers and the kernel's notices (`facts.rs`) read these (`key_scheduler::first_party::command`); the ledger books a command to the package whose manifest or `register!` list has it. Every package declares its commands here: the host's tables, its booking families and the kernel's notice lists name only the host's and the kernel's own, and guard tests check them against every `register!` list |
| `permissions` | what it asks for, each with a reason (`background` for jobs) |

## 3. Rust

### The crate

The crate depends on kernel crates only (`key-plugin`, `key-store`, `key-safe-http`, …) and
never on another plugin's crate. It registers through one macro:

```rust
key_plugin::register! {
    id: "org.key.feeds",
    manifest: "../../../manifest.json",
    commands: ["feeds_subscriptions", "feeds_subscribe", /* … */ "feeds_poll"],
    start: Feeds::start,
    actions: { "feeds.subscribe" => "feeds_subscribe", /* … */ "feeds.poll" => "feeds_poll" },
}
```

- `commands`: the host commands it answers (exact names, or prefixes ending in `_`). Existing
  renderer calls keep their command names, so the move changes no behaviour.
- `actions`: each manifest action and the command that runs it. Parameters are checked against
  the manifest's schema, `workspaceId` is taken off, and the command gets the rest.
- `start(&Host) -> Arc<dyn Instance>`: the instance, made on first use in each workspace host.
  `Host` lends the workspace's `store` and the seams the host provides (`host.service(name)`).
  `Instance::dispatch` runs a command, `busy` keeps the host from suspending, `stop` ends work
  in flight when the plugin is turned off.

### Reaching other areas

Through seams the host provides, called with JSON (`key_plugin::Service`), never by importing
the area: feeds asks `web.openalex` (`get`, `parseWork`, `filters`, `fields`;
`crates/key-desktop-host/src/seams.rs`) for OpenAlex. Kernel services are crates (safe HTTP:
feeds' own fetching is `key-safe-http`, `crates/key-feeds/src/net.rs`).

### Data

New tables: the crate's own `ensure_schema` on the workspace store, or K2's plugin data
(`data` in the manifest). Turned off, nothing is dropped: the data stays dormant until the
plugin is on again or uninstalled. Feeds' tables are the exception for now (see §9).

Plugin data actions. A plugin reads and writes its own data with `plugin.data.field.get`,
`.list`, `.set`, `.setMany`, `.delete`, `plugin.data.record.get`, `.put`, `.putMany`, `.delete`,
`.list`, `plugin.data.query`, `plugin.data.cache.clear` and `plugin.data.declare` (in JS,
`key.data.*`). It leaves `plugin` out: the kernel stamps the calling plugin, and a plugin naming
another plugin's data needs the `pluginData {plugin, write}` permission for it. The data is the
plugin's own JSON (`data` and each record's `data` are opaque to Key; the manifest's `data`
section declares their schemas). The same actions are public (`docs/api`): an API, MCP, CLI or
agent client names `plugin`, and its grant must cover that plugin's namespace (an action pattern
such as `org.example.replications.*`, or every action), besides the `plugin.data.*` action
itself. The parameters are the namespace (`plugin`), the key (`item` and `field`, or
`collection` and `id`) and the JSON value.

### The registration entry

Hosts do not import packages. `tools/plugin-packages.mjs` writes, from the manifests:

- the block between `# BEGIN plugin packages` and `# END plugin packages` in
  `crates/key-desktop-host/Cargo.toml` (one path dependency per package crate), and
- `crates/key-desktop-host/src/plugins.rs`: `first_party()`, the list the host starts its
  packages from (`key_plugin::Plugins`), and each package's `tests/host.rs`.

The host dispatches by command and action through `Plugins` (`backend.rs`, `actions.rs`,
`main.rs`), so no dispatch table names an area. `npm run plugins:packages` regenerates;
`check:layers` fails when the files are stale, and treats the generated block as the
registration entry rather than an import.

## 4. UI

- `ui/index.tsx` is loaded by the shell from `renderer/plugin-index.ts` (the bundler's glob
  over `plugins/org.key.*/ui/index.tsx`, beside `renderer/plugins/*.tsx` for areas not moved).
  Nothing else imports a package: not App, not WorkspaceContent, not another plugin.
- It registers through the shell's points only: views, sidebar items, status items, settings
  pages (`contributeSettingsPage` with a `render`; workspace pages get `workspaceId` and
  `invoke`), menus, panels, inspector sections.
- Other plugins' UI reaches it through renderer seams (`contributions/seams.ts`): the
  provider calls `provideSeam(owner, "<id>.<name>", service)`; a consumer calls
  `useSeam<T>(name)` and draws nothing from it while the provider is off. The service's type is
  exported from `ui/api.ts` and imported with `import type`, which is no runtime dependency.
  Feeds provides `org.key.feeds.follow` (Follow and "Alert me" buttons on entity pages, web
  results, source pages and collections) and `org.key.feeds.inbox` (the Inbox's feed filters,
  "why it is here", what is followed, Check now and Feeds & alerts); it consumes the library's
  `org.key.library.inbox` (the Inbox changed, was looked at, open it, its counts).
- Import app modules by relative path (`../../../apps/key-office/apps/key/src/renderer/…`);
  bare imports resolve through the app's `tsconfig.json` paths and Vite's `dedupe`.
  Bare imports: a package has no `package.json` dependencies and no `node_modules`. It uses the
  app's copy of an npm package. To import one (for example `@tanstack/react-virtual`): add it
  to the app's `package.json` dependencies, add its name to `DEDUPE` in
  `apps/key/package-dedupe.ts` (Vite, electron-vite, vitest and package specimens resolve it
  from the app, one copy), and add a `paths` entry for it, or its scope's `/*`, to
  `apps/key/tsconfig.json` (TypeScript finds its types). `npm run check:package-imports` fails
  when either is missing. Exempt: Node built-ins, the app's own aliases (`@key/*`,
  `@key-reader/*`, the `@tauri-apps/api/*` shim), `vitest` and `electron`. CSS is
  imported by the component that uses it; keep the import order of moved files (it sets the
  cascade).
- A lazily loaded part (a tab's page, an editor) never imports an app module that only the
  shell's start-up imports: Rollup would put that module in the shell's entry chunk and a PDF
  tab, which loads plugin-index, would reach the shell through it. It takes such things from a
  module plugin-index also loads (the contribution points, the command registry with the
  editors' `registerEditorCommands`, `SHOW_DOCUMENT_INFO` in `contributions/inspector.tsx`) or
  through the shell's seams (`org.key.shell.palette`, `org.key.shell.share-targets`, in
  `contributions/seams.ts`). The renderer build fails otherwise (`entry-isolation-plugin.ts`).

## 5. Main

`main/plugin.ts` default-exports a `MainPlugin` (`main/app-plugins.ts`), found by the same
kind of glob. Keep it to presenters (window-bound OS UI) and wiring: feeds' watches the network
and power and tells the hosts (`hostPrelude` for a starting host, `broadcast` for running ones).
A timer that runs plugin work becomes a manifest job: the kernel's ledger wakes it
(`scheduler.jobs.due`), main runs its action as the plugin (`PluginDataLifecycle.runJobs`) in
each running workspace, and reports it done (`scheduler.jobs.done`). Never early, later under
battery or load; a job runs the plugin's own action only.

Actions only main can run are manifest actions with `"target": "main"`: the plugin registers
their handlers with `context.actions({...})`, main's action host (`MainPlugins.runAction`,
beside the workspace actions in `index.ts`) checks the closed parameters against the manifest
and runs them, and `context.invoke(workspaceId, command, args)` runs the plugin's own host
commands for the steps that belong in Rust. Areas main still owns reach plugins as seams the app
provides (`MainPlugins.provideHost`): the AI service is `org.key.ai.completion`
(`AiCompletionSeam` in `main/ai/service.ts`: `ask`, `status`); keys stay in main. What the app
lends a main half is an `org.key.shell.*` seam typed in the package's `main/api.ts`
(`org.key.shell.documents`, `.library`, `.findPdf`, `.web`); the half provides its services under
its own id (`org.key.office.main`, `org.key.library.main`, `org.key.pdf.findPages`,
`org.key.web.pages`, `org.key.search.main`) and `main/shell-main.ts` asks for them at each use with an
`import type` of that `api.ts`. A prelude request may answer undefined (not ready yet) and is
then left out.

A main half contributes to the app's windows through the kernel's points in `MainPluginContext`,
each removed when the plugin stops, so `main/shell-main.ts` names none of it:

- `menu(slot, items)`: entries in the app menu at a slot the menu keeps for plugins
  (`file.open`, after Open…; `file.share`, after Share…). `items` is asked each time the menu is
  built, and the menu is built again when a plugin's entries come or go (`onMenuChange`).
- `tabActions({name: handler})`: shell tab actions (`key:tab-action`, the renderer's tab verbs).
  A handler gets the window (opaque, handed back to the app's services) and the parameters; an
  undefined answer answers with the window's tabs, as the shell's own actions do. A plugin's
  action is asked before the shell's.
- `content(section, {save, canClose})`: File › Save and Save As and the tab menu's Save As for
  tabs showing the plugin's content section, and whether such a tab may close.
- `ipc`: main's IPC (`handle`, `on`); what the plugin registers goes with it.

Office's documents are the first user (§30).

## 6. Disabling

Turning a package off in Settings › Plugins:

| Where | What happens | Code |
|---|---|---|
| Kernel | its actions are refused (`plugin_disabled`) for every caller; it leaves the ledger, so no job wakes | `crates/key-kernel` |
| Main | its `main/plugin.ts` stops and its host preludes go; every host hears `plugins_state` | `app-plugins.ts`, `kernel/native-plugins.ts` |
| Host | its instance stops; its commands and actions answer "<Name> is turned off in Settings › Plugins" | `key_plugin::Plugins` |
| Renderer | every contribution and seam it registered leaves every point at once | `contributions/registry.ts` |
| Data | kept, dormant | — |

Turning it on restores all of it without a restart. Each package has a disable test covering
these rows: feeds' are `crates/key-feeds/tests/lifecycle.rs` (kernel and host) and
`tests/disable.test.tsx` (renderer and main).

## 7. Tests

| Kind | Where | Runs with |
|---|---|---|
| Rust unit tests | in the crate | `cargo test` in `crates/<crate>` |
| Rust lifecycle and disable | `crates/<crate>/tests/` (the real kernel over the real manifests) | same |
| Rust over a host's real seams | `tests/host.rs`, compiled into the host by `plugins.rs` | `cargo test` in `crates/key-desktop-host` |
| TS | `tests/*.test.ts(x)` | the app's vitest (`vitest.config.ts` includes packages) |
| Pixels | the app's specimens; add one for the area first if none shows it | `scripts/action-specimen.cjs` and friends |

## 8. Checklist for the next mover

1. Add a specimen for the area's surfaces if none shows them, commit, and capture a baseline
   at that commit (under the specimen lock).
2. `git mv plugins/first-party/<id>.json plugins/<id>/manifest.json`; add `runtime.crate`,
   the typed actions with schemas, `owns.actions`, jobs and permissions. Drop `owns.paths`
   for files that move into the folder.
3. Move the Rust into `plugins/<id>/crates/<crate>` (`git mv`, so history follows). Replace
   imports of other areas with seams the host provides; register with `key_plugin::register!`.
   Run `npm run plugins:packages`.
4. Move host tests that need the host's real services to `plugins/<id>/tests/host.rs`.
5. Move the renderer files into `ui/`; turn `renderer/plugins/<area>.tsx` into `ui/index.tsx`;
   replace every import of the area from elsewhere with a contribution or a seam (`ui/api.ts`
   for types).
6. Move main's part into `main/plugin.ts`; turn timers into manifest jobs.
7. Write the disable tests (§6).
8. Run the area's tests, the pixel diff (zero changed pixels), `check:ownership`,
   `check:layers --update` (the baseline only shrinks), typecheck and build.
9. Record in `tracker.md` what moved, what stayed and why.

## 9. org.key.feeds: what moved, what stayed

Moved: the feed engine, parsing, suggestions, previews, OPML and its fetching
(`crates/key-feeds`); its 18 typed actions (`feeds.*`); polling as the `poll` job (60 s,
background class); its host commands; FeedsManager, the follow finder and buttons, the
new-items status item and the workspace settings page (`ui/`); the
network and power watcher (`main/plugin.ts`); its tests.

Stayed, on purpose or for a decision:

- **Scheduling** (done in the modular closeout): feeds' own `feeds_*` commands' classes and slow
  lane are its manifest's `scheduling.commands`, and the ledger books them by its `register!`
  list; `priority.rs` and `scheduler_host.rs` no longer name them.
- **Timing.** Polling waits for the ledger's job instead of a 60-second thread tick that
  started 20 seconds after the host: the first check after launch comes a minute or two later,
  on battery up to about five. A follow, an import or a changed subscription is still checked
  at once. `KEY_FEEDS_TICK_MS` and `KEY_FEEDS_START_DELAY_MS` are gone; smoke runs use the
  scheduler's test cadence instead (`KEY_SCHEDULER_TEST_CADENCE_MS`, which the kernel and main
  take only in test mode: every job falls due at most that often and runs without the grace).

## 10. org.key.canvas: what moved, what stayed

Moved: the canvas's handlers and what a canvas document links (`crates/key-canvas`:
`register!` with `store_canvases`, `store_canvas`, `store_canvas_save`, `store_canvas_delete`
and a new `store_canvas_create`, and `links.rs`, the cards' and connectors' links); its five
`library.canvas.*` actions, now the manifest's (`library.canvas.delete` destructive); the canvas
page and cards, its toolbar and `canvas.*` surface commands, `canvas-chrome.css` and
`canvas-content.css`, the document model, the palette's New canvas, Send to canvas and the
open-canvas send targets (`ui/`); their tests (`tests/`, `crates/key-canvas/tests/`).

Seams. The package provides `org.key.canvas.items` (`ui/api.ts`: list, create, rename, remove
with undo, duplicate, send items as cards, describe for previews). The library's Workspace
section lists canvases and creates, renames, deletes, duplicates and drops onto them through it;
Home's New canvas tile, Send to's canvases and "New canvas with these", and item previews of a
canvas use it too, and show nothing of canvases while it is off. The canvas takes the library's
item dragging, drops and links from `org.key.library.items` and the note editor and its helpers
from `org.key.notes.editing` (both added, in `renderer/plugins/library.tsx` and `notes.tsx`).

Stayed, on purpose or for a decision:

- **The `canvases` table** is key-store's: links, the link picker, search, smart queries,
  databases' bound rows and plugin data read canvases' titles, and triggers keep database title
  search current. `Store::save_canvas` now takes the links to write from its caller (the
  plugin's `canvas_links`), so key-store no longer reads a canvas document.
- **`content-colors.ts`** (was `canvas/canvas-colors.ts`): the content and highlight colour
  tables are the shell's, used by the inspector, highlights and item previews as well.
- **The `new-canvas` default binding (⌘⌥C)** stays in the shell's `commands/catalog.ts` with
  every command's default keys; contributions cannot declare keys yet.
- **Main's tab restore** asks `library.canvas.get` (with `note.get` and `library.source.get` for
  the other kinds, `main/saved-tabs.ts`). While the plugin is off the read is refused and the tab
  is kept: the window draws it as turned off with "Turn on Canvas" (`PluginOffView` in
  `contributions/views.tsx`, for every plugin's tab types), and its content returns with it.

### The Inbox is the library's (the follow-up)

The lead's decision: clips, saves and feeds all deliver into the Inbox, so the Inbox belongs to
the library and feeds owns only subscriptions and fetching.

- **Tables.** The library keeps the Inbox's rows in key-store (`inbox.rs`): `inbox_items`,
  `inbox_item_keys`, and `inbox_senders` / `inbox_item_senders` (what delivered each item, with
  the sender's plugin, kind and title, so the Inbox filters and says why an item came while
  feeds is off). Feeds keeps `feed_subscriptions` (what is followed and its fetch state) through
  its own `ensure_schema` (`crates/key-feeds/src/subscriptions.rs`, on `Store::plugin_tables`).
  A workspace from before the split is migrated once on open, in one transaction: the shared
  tables are renamed to the library's and each subscription becomes a sender; the subscriptions
  table is feeds' and keeps its name and rows.
- **The library seam.** Feeds registers each subscription as a sender (`register_inbox_sender`,
  renamed with it), delivers what it found (`Store::deliver_to_inbox`), reads its senders'
  counts (`inbox_sender_counts`) and removes a sender with what only it brought
  (`remove_inbox_sender`). Retention and purging are the Inbox's (`inbox_retention`,
  `purge_inbox_items`); feeds' settings page and its `poll` job call them.
- **Commands and actions.** The Inbox's item commands are `inbox_items`, `inbox_set`,
  `inbox_added`, `inbox_mark_read` and `inbox_counts` (host `inbox_commands.rs`), typed as
  `library.inbox.items`, `.set`, `.added`, `.markRead` and `.counts` (key-actions `inbox.rs`).
  Their old `feeds_*` names stay as hidden aliases: answered, classed and booked as the new
  ones. The renderer makes no raw `feeds_*` call: feeds' UI uses its typed `feeds.*` actions
  (`ui/actions.ts`), the Inbox page the library's.
- **UI.** The Inbox's sidebar row and count are the library's (`renderer/plugins/library.tsx`,
  `useInboxCounts`), so the row stays when feeds is off. Feeds keeps the new-items status item,
  reading the counts through `org.key.library.inbox` (`counts`), and offers the Inbox
  `subscriptions` and `checkNow` through `org.key.feeds.inbox`. Feeds' styles (the manager,
  Follow toggles, its settings glyph) left `inbox.css` for `ui/feeds.css`.

## 11. org.key.review: what moved, what stayed

Moved: `crates/key-review` (the review engine) and its host commands
(`review_commands.rs`, `review_std_b.rs`, `review_commands/library_{links,sync}.rs` are now
`src/host/`), registered with `register!` (`commands: ["review_", "library_journal_step"]`);
its 145 `library.review.*` actions, now the manifest's (removed from key-actions; names,
schemas and destructive facts unchanged); the review page, screening, extraction, risk of bias,
certainty, PRISMA, the reader, the sheets on the hosts point, the palette rows and the sidebar
section (`ui/`); their tests (`tests/`, `crates/key-review/tests/`).

The two paths that stayed legacy are typed main actions now (`target: "main"`, `main/plugin.ts`):
`library.review.aiSuggest` and `library.review.aiExtract` ask the AI service through the
`org.key.ai.completion` seam between the host's request and answer steps (`review_ai_request`,
`review_ai_answer`, `review_ai_extract_request`, `review_ai_extract_answer`), and
`library.review.fulltextBytes` reads the file `review_fulltext_info` names (the host's binary
`review_fulltext_bytes` is gone).

Seams. The host lends `library.files` (import a file, attach keeping, wake the indexer or
hygiene), `metadata.openalex` (the library's OpenAlex requests and Crossref notices),
`web.identifiers` (DOI and PMID lookups), `literature.runs` (database search runs) and
`bibtex.records` (records files read by key-biblio); the crate's tests read files with
key-biblio as a dev-dependency, which the layer lint no longer counts. The library's ⌘Z steps
the review's side through the host's `library_journal_step` hook (`Plugins::answers`), and is the
library's own while the review is off. In the renderer the package provides
`org.key.review.source` (a source page's review links and badges) and `org.key.review.send`
(a database run's Send to review); it consumes `org.key.literature.search`,
`org.key.web.browserBar` and `org.key.pdf.reading` (added to those areas' renderer plugins).
Generic helpers it shared with literature (`downloadText`, `countText`, `Popover`) are the
shell's `shell-kit.tsx`; its help texts are the shell's help registry (`help-review*.ts`).

Stayed, on purpose or for a decision:

- **The reviews file** (`reviews.sqlite3` beside the library) was always the review's own; it
  stays where it is and dormant while the plugin is off.
- **Scheduling and notices** (done in the modular closeout): the review's commands' classes, slow
  lane and notices are its manifest's `scheduling.commands`: a `review_` entry gives every
  command no entry names its `review-changed`; reads have entries without notices; screening
  decisions, resolutions and judgements declare their facts (`review-decided`, with
  `review-conflict` when the result's state is `conflict`). `priority.rs`, `scheduler_host.rs`
  and the kernel's `facts.rs` no longer name review commands (`crates/key-kernel/tests/events.rs`
  checks each against the kernel's earlier output). The channels' fact names
  (`org.key.review.decided`, …) are still the kernel's `CHANNELS`.
- **Main's review browser** (a browser in the review's full-text pane, `index.ts`) and
  `review_reader_follow` stay in main: they are window and browser glue.
- **The add-to-review selection action** was already a contribution owned by the review.

## 12. The reference managers: org.key.zotero, org.key.endnote, org.key.bibtex

Moved: `crates/key-zotero` and `crates/key-endnote` (their instances hold the run lock and
progress the host held), and a new `crates/key-bibsync` with `bibsync.rs` and `autoexport.rs`
from `key-biblio`; their 27 `library.zotero.*`, `library.endnote.*`, `library.bibFile.*` and
`library.autoExport.*` actions, now the manifests' (schemas unchanged); the Key Sync timer and
installer, EndNote's and the .bib links' timers (`main/plugin.ts`); the Zotero sheet, status
item, settings and marks, the EndNote and .bib panels and settings (`ui/`); their tests.

Contributions and seams:

- **The Add sheet's tiles** are a shell point (`contributions/add-managers.tsx`: the tile, its
  panel and which dropped paths it takes, plus the pieces panels share). Each plugin adds its
  tile; Mendeley and the other file-only managers are the library's (`add-manager-panels.tsx`).
- **Workspace Settings › Zotero** is the library's page drawn from sections
  (`contributeSettingsSection`): Zotero's, EndNote's and the .bib links'. It hides only when all
  three are off.
- **Zotero's marks** in the library (rows, collections, a source's Zotero line) come through
  `org.key.zotero.marks` (`ui/api.ts`); the library's side is `renderer/zotero-marks.tsx`, which
  draws nothing while Zotero is off. Main's `ui.zotero.plugin` reaches the installer through the
  main seam `org.key.zotero.plugin`.
- **The library** is reached from Rust through the host's `library.import` seam (`attachFile`,
  `imported`, which wakes indexing and lookups).
- **Auto-export** runs in each host's bibtex instance; a host prelude from `main/plugin.ts`
  starts it with the host, and turning the plugin off ends it.

Stayed, on purpose or for a decision (see the tracker): the sync timers stay timers (the ledger
cannot carry Key Sync's pace or a 15-second cadence); the Zotero database timer and the Zotero
workspace helpers stay in main's `index.ts` (workspace registry, app settings, proxies) but run
Zotero's actions as the plugin. `key-biblio` and the citation keys are the core
`org.key.citations`' (the layer map), so they work while BibTeX files is off; automatic exports
are BibTeX files': their section of Workspace Settings › Citations & export, the failing-export
status item and the export sheet's "Keep exported…" (through `org.key.bibtex.autoExport`) leave
with it.

Their commands' classes and slow lanes are their manifests' `scheduling.commands` (`store_zotero_`
and `store_autoexport_` slow family prefixes, with the quick status, progress, location and
targets commands listed), and the ledger books them by their `register!` lists, so
`store_bib_link*` and `store_autoexport_*` now count as BibTeX files' work rather than the
library's.

## 13. org.key.literature

Moved whole: `crates/key-connectors`, the connector specs, fixtures and trust root (`connectors/`) (with the host's database search as `search.rs`), 28
`literature.*` actions, the update check as the `checkUpdates` job, the Database search tab and
everything it draws (`ui/`), Settings' connectors group (through a seam Settings draws), and a
main half that tells hosts `db_options` itself (2026-12-03: a starting host's prelude, running
hosts when it starts and whenever the keys are told again, from the kernel's
`services/setup.ts` `hostKeys` and `onHostKeysChanged`; the shell's key requests no longer name
it, and nothing is sent while literature is off). It reaches the library through the host's
`library.add` seam and other plugins' UI through `org.key.library.works`, `org.key.pdf.find`,
`org.key.library.sourceMove` and `org.key.review.send`; review reaches it through
`org.key.literature.search` and the host's `Plugins`. A package's bare npm imports other than
React need the app's tsconfig `paths` and Vite `dedupe` (§4, `check:package-imports`; `@tanstack/react-virtual`,
`@key/design-system`); vitest
compiles package JSX with the automatic runtime (`esbuild.jsx`).
Its `db_*` commands' classes and slow lane are the manifest's `scheduling.commands`;
`db_search_cancel` and `db_estimate_cancel` are `immediate`, so the host answers them ahead of
the queue through `Plugins` without naming them.

## 14. org.key.fill

Moved: the engine and cells (`crates/key-fill`, from key-store), 26 `fill.*` actions, the
status item, the fill sheet and the cells' marks (`ui/`, the seam `org.key.fill.ui`). A package
whose tables live in the workspace database and whose edits change sources uses key-store's
`plugin_store` (writer, readers, journaled edits, source writes, formulas) and makes its tables
on first use; a library event it must follow while off is recorded by a trigger it owns
(`fill_renames`). A consumer that wraps children in a provider's component uses
`useSeam(…)?.X ?? Passthrough`. The driver is the package's main part (`main/driver.ts`) with its
`fill.driver.*` actions (`"target": "main"`) and automatic recipes as the `auto` job, asking main's
AI service through `org.key.ai.completion`. Its `store_fill_*` commands' classes and
source-change refreshes are the manifest's `scheduling.commands`. Stayed: `fill.property.*`, the legacy per-property
primitives (key-actions `property_fill.rs`): their commands (`workspace_agent_property`, `_save_agent_property`,
`_agent_context`, `_apply_property_proposal`, `_fill_known_property`) are answered by the desktop
host's library store (`library_store.rs`) with the older key-library workspace as fallback
(`backend.rs`), and read the library's recipes and sources, not fill's tables. A manifest action
can only map onto a command its own crate answers (`register!`), so moving them would mean moving
that store code and the key-library fallback into key-fill, which is no clean move; they stay, and
the kernel still refuses them while fill is off (`owns.actions: fill.*`).

## 15. org.key.api and org.key.cli

Moved: main's local API (the listener, REST, the MCP tool export, events, pairing, sessions and the
Settings IPC) into `plugins/org.key.api/main`, Settings › Local API into its `ui/`, and the
`org.key.api.sessions` seam's types into `main/api-sessions.ts`; the `key` binary
(`crates/key-cli`), the install helper and Settings › Command Line into `plugins/org.key.cli`.
Neither has a host crate: the API runs in main and the CLI is a client of it, so both keep
`runtime: declarative` and `npm run plugins:packages` links nothing. Caller identity, grants,
hashed tokens and the audit log stay the kernel's (K9, sealed); the packages own only the surfaces.
Turned off, the API's listener closes (`key` says Key isn't running), its callers and the CLI's
are refused with `plugin_disabled`, pairing is refused, the Settings pages and IPC channels go;
the CLI needs the API, so it goes off with it. A package's npm imports in main resolve through
the app's one list (`package-dedupe.ts`: `dedupe` for the main, renderer and vitest builds, `PACKAGE_ALIASES` for specimens rooted in a package) and tsconfig `paths` (`@modelcontextprotocol/sdk`).
Settings › Local API and › Command Line call the packages' actions: `api.status`,
`api.configure`, `api.clients.issue`, `.revoke`, `.activity`, `api.sessions.stop` and
`cli.install.status`, `.add`, `.remove`, run in main in the Settings window's workspace
(`ui/actions.ts`). Like every action they are exposed to clients and published in `docs/api`
(2026-12-04). The changes (all but the two `status` reads) are shell-only (`shellOnly`, which
implies `personOnly`, §16): in Key's windows only a workspace shell runs them; main stamps each
renderer call with its origin (`facts.origin`, `shell` or `view`, `main/actions-ipc.ts`) and the
kernel refuses a view, a plugin's page window and main. An API, MCP, CLI or agent caller may call
them: Key asks the person in its sheet first (`reason: "person"`), and main runs the approved call
in the frontmost workspace window, opening one when none is open. The preload names neither plugin. MCP
tool calls keep each client's catalogue per workspace (`ExternalActions.listCached`) until a
plugin turns on or off, the Office host restarts, a client is revoked or its grant changes.

Settings › Plugins counts a package's source files: every file git keeps under `plugins/<id>/`
(`tools/plugin-packages.mjs` `packageFiles`), beside `owns.paths` for the areas not moved yet.
The renderer's builds, dev server, specimens and test runs write the index
(`renderer/contributions/package-files.json`, ignored by git) before they bundle
(`apps/key/package-files-plugin.ts`), so the packaged app has it and nobody regenerates it.

## 16. org.key.agent

Moved: `crates/key-agent-core` (with `key-agent-host`, a process of its own that main supervises;
`[package.metadata.key-plugin] process` keeps it out of the workspace host's link list), the main
half (`main/`: host, runtime, service, session tools, the tool gate), the sidebar, the window, the
composer and model picker, Settings › Agent, the palette's Show agent and the activity bar's Agent
(`ui/`), and their tests. The renderer's sixteen `agent:*` IPC calls and `window.keyAgent` are
gone: fifteen typed `agent.*` actions (`"target": "main"`, in the manifest) replace them
(`agent:open-link` and `agent:open-external` became `agent.openLink`), called from `ui/actions.ts`.
They are app actions (`scope: "app"`, §2): threads are the app's, so no call names a workspace;
only `agent.openWindow` keeps `workspaceId` as an ordinary parameter, the workspace the agent
window opens on (its address names it). Thread events stay a live bus event on the `agent-event`
channel. Key's tools reach a thread as before, through `org.key.api.sessions`: each session is an
`agent:<session>` caller (K9) and sees the kernel's catalogue for it.

Exposure. Every action is exposed to API, MCP, CLI and agent clients and listed for them
(decided 2026-12-04: Key is reachable in any way). A third-party plugin may opt one action out
with `"expose": false` (the kernel then neither lists nor runs it for those clients); first-party
manifests may not (`Manifest::validate`). A manifest action may say `"personOnly": true`: it is the
person's own act, so any other caller's call asks the person in Key's sheet first (`confirm`,
`by: "key"`, `reason: "person"`). `agent.respond` (an agent never answers its own approvals
unasked), `agent.configure`, `browserBridge.pair` and `.unpair` are person-only. A plugin's page
window (the agent window, `MainPluginContext.openPage`) runs actions in the workspace its address
names. An action may also say `"shellOnly": true`: in Key's windows only a workspace shell runs it
(§15); other callers ask and run in the frontmost workspace window.

Turned off: the panel, view, palette entry, settings page and activity item leave; main's
handlers stop (calls answer that the plugin is not running), the agent window closes and running
threads end; transcripts and sessions stay in `<userData>/plugins/org.key.agent`.

## 17. org.key.browser-bridge

The layer map had the add-on's protocol in the shell; the lead made the connection an app plugin.
Moved: the paired local connection (`main/bridge.ts`, the fixed `127.0.0.1:47615` listener), what
the extension may ask (`sources.ts`, `extension-api.ts`, `document.ts`), the browser list, the
PDF-download check and the development reload (`main/`), and their tests. The extension
(`extensions/key-browser`) stays the shell's add-on: data-only contributions, no remote code.

- **What the app lends it**: `org.key.shell.browserExtension` (`shared/browser-extension.ts`):
  where pairings and received files live, whether to listen (never in test runs), the library
  through actions and host commands, workspaces, the theme and plugins' page contributions (K8).
- **What it provides**: `org.key.browser-bridge.connection` (`main/api.ts`: connected browsers,
  `fetchPdf`, status, whether a browser downloads PDFs, bring a waiting tab forward), used by
  institutional access, web search and the notification; `org.key.browser-bridge.outbox`, which
  the review's `review.outbox.*` uses (those stay org.key.review's).
- **Actions**: `browserBridge.status`, `.pair`, `.show`, `.unpair` (`"target": "main"`,
  person-only, `scope: "app"`: pairings are the app's, so no call names a workspace). Settings › Library access pairs and unpairs through them and Key's "Show in …"
  notice runs `.show`; `access.status.get` (org.key.access) reads the seam and says `bridge: false` while it is off.
- **Turned off**: the listener closes, its seams and actions leave, pairings stay in
  `browser-bridge.json`. The extension finds no Key and shows "Key not connected" (it cannot tell
  Key closed from the bridge off, so its copy covers both); Library access says "The browser bridge
  is turned off"; Find PDF falls back to Key's own browser; the review's outbox answers "The
  browser bridge is not running". On again, it listens with the same pairings.
- **Citing**: the extension's cite, keys, BibTeX copy and bibliography merge run citations' typed
  actions (`library.cite.render`, `.links`, `library.bibliography.copy`, `.upsert`,
  `library.citationKey.get`) through main's catalogue, not their host commands; the kernel refuses
  them while Citations is off, so `/info` answers `canCite: false` (checked with
  `library.cite.links`). `tests/sources.test.ts` checks no `store_cite*`, `store_biblio*` or
  `store_citation_key*` command is named.
- `pace.ts` was only institutional access's (`plugins/org.key.access/main/access-pace.ts`).

## 18. org.key.access

Moved: the host's `web_access_*` commands, now answered by `crates/key-access` (`register!`) as
the typed actions `access.institution.list`, `access.route.list` and `access.platform.list`,
with the routing itself (from `key-scholar-access`: library proxies, publishers' institutional
sign-in addresses, institution search, a DOI's first hop, the pause per publisher, their data and
tests). The crate reaches the network only through the host's seam `metadata.scholarAccess`:
`send` (one of its three services, SeamlessAccess, the UK federation's generator and doi.org,
through web search's bounded client and memory cache, each redirectable to a local mock by
`KEY_WEB_SEAMLESSACCESS_URL`, `KEY_WEB_WUGEN_URL`, `KEY_WEB_DOI_URL`) and `directPdf` (an
article's PDF address, `direct_pdf`, which stays the metadata area's `key-scholar-access` because
Find PDF's open-access chain uses it too). The routing tests moved with the code
(`crates/key-access/tests/routing.rs`); the host's access tests run the plugin over the real seam
(`tests/host.rs`).
Main's half (`main/plugin.ts`) holds the route through the person's browser (`access-route.ts`,
with its per-publisher pause `access-pace.ts`) and eight `"target": "main"` actions that replace
the `key:access` and `key:proxies` IPC: status, ask publishers again, and the person's library
proxies (`access.proxy.list`, `.import`, and the person-only `.prefs.set`, `.save`, `.remove`,
`.network`: no API, agent or plugin caller changes where Key's browser goes). The preload's
`proxies` bridge is gone; the smokes (`smoke-proxies.cjs`, `record-screenshots.cjs`) call the
actions. The person's
browsers are the browser bridge's (§17): the route fetches through `org.key.browser-bridge.connection`
by name, the status says `bridge: false` while it is off, and Settings › Library access and the
"needs you" notice connect, disconnect and show a waiting tab with its person-only
`browserBridge.pair`, `.unpair` and `.show`. Key's own browser, the person's proxies, the settings
and the notices are the browser shell's main seam `org.key.browser.access`
(`main/browser/access-seam.ts`)
and provides `org.key.access.route` to Find PDF (main's web search, and with it a review's full
text find through `org.key.web.findPdf`); while the plugin is off Find PDF goes without it: the
open-access chain's answer stands and the publisher's page opens in Key's browser. UI (`ui/`):
Settings › Library access (a settings page placed with `after: "web"`, so it keeps its place),
the passkey sign-in card over a browser tab, and the "needs you in your browser" notice (an
`app.end` host). A package page whose styles used to load before the shell's: keep the computed
result (`.kx-access-lede` keeps the footnote margin it always showed).

## 19. org.key.reading

Moved: the reader-driven status (`crates/key-reading`: opening a source moves it to in progress,
its last page to read, never past a status set by hand; from key-store's `reading_event`), the
host's `store_reading`, `store_reading_event` and `store_set_reading_status` (registered with
`register!`, the same names) and their three `library.reading.*` actions (now the manifest's;
schemas unchanged, removed from key-actions); the status control, the source's reading summary
and the library's To read and Recently read views (`ui/`, the seam `org.key.reading.status`);
main's reader events (`main/reading-events.ts`, the seam `org.key.reading.events`) and the browser
extension's "Reading list" choice (`org.key.reading.list`); their tests.

The data is the library's shared rows and stays in key-store behind its reading seam
(`reading.rs`: `Store::reading`, `set_reading_status`, the `source_reading` table and
`sources.read_state`), because the library's lists, filters, sorting, formulas and the Inbox
read or write them; the crate writes through `plugin_store` (new: `resolve_source`). Related
sources (`library.relation.*`, `related-sources.tsx`) are the library's and stay on while the
reading list is off. Off: its actions and commands are refused; the source page, a selection and
the Status column show no control (the column shows the status as text); the library's views
lose To read and Recently read (an open one goes back to All); readers report nothing; the
extension is told by `/info` (`readingList: false`) and offers neither the panel's Library |
Reading list choice nor the pill's "Add to reading list", and a save that asks for the list is
saved to the library only. The PDF reader's "Mark as read" button (its own page, without the
plugin index) hides because its reading actions are refused. The shell's `ContextMenu` moved
out of `DatabaseView.tsx` into `context-menu.tsx` (re-exported there) so a package can use it.

Both packages follow main's later conventions: a Help topic each (`library-access`, `reading-list`,
with their explanations in `ui/help.ts`; the `reading.status` hint left the shell's registry) and
their host commands' classes, slow lane, source-change refresh and booking in their manifests
(`scheduling.commands`, §2). The extension's "Reading list" choice reaches `org.key.reading.list`
from the browser bridge's `main/plugin.ts` (§17) by name.

## 20. org.key.media (the first core package)

Moved: the media commands (`store_media_get`, `_save` with `media`, `_annotations`,
`_captions_parse`, `_transcript_attach`, `_anchor_parse`, `_link`, `_import_file`) from the host's
`media_commands.rs` into `crates/key-media` (`register!`, same names), with caption format
reading (`captions.rs`, from key-store: WebVTT, SRT, YouTube json3/srv3/XML, TED, segments); its
eight `library.media.*` actions (now the manifest's; schemas unchanged, removed from key-actions);
the reader (image viewer, video player and their keys as surface commands, transcript,
annotations, captions import) and the media open/focus helpers (`ui/`,
typed calls in `ui/actions.ts`); the specimen (`specimen/`, built by
`apps/key/media-specimen.vite.config.ts`); their tests.

The data is the library's and stays in key-store behind its media seam (`key_store::media`):
a source's media state in its properties, annotations in the shared `annotations` table,
caption and annotation text in the search `chunks`, anchors (`anchors.rs`, used by links) and the
`Cue` shape. `Store::attach_transcript` now takes cues the plugin read. Adding an address
(`library.source.importUrl`, the extension's and drop/paste video saves) and web clips stay the
library's and web's (`media_commands.rs` keeps them), and so is the library toolbar's
add-by-address sheet (`renderer/AddAddress.tsx`); a video's captions found on its page are read
through the plugin (`Library::read_captions`, `Plugins` bound after start) and skipped while it is
off. A note's pasted image is the notes' own host command, `store_note_image_save` (it was
`store_media_save` without `media`), kept by the library's store whether Media is on or off. The
eight media commands schedule themselves (`scheduling.commands`: `store_media_save` interactive,
`store_media_import_file` and `store_media_transcript_attach` slow); the host's tables no longer
name them.

Seam: `org.key.media.sources` (`ui/api.ts`: `Reader`, `address`, `open`, `focus`). The source page
draws the reader for images and video, the add-by-address sheet takes Media's wording for images
and video ("Add web or media…"; "Add web page…" while it is off, still adding any address), and search hits,
item links and note links open a time or region through it. Turned off: actions and commands are
refused, the seam goes, image and video sources open as plain sources whose page shows "Media is
turned off" with **Open with Media** (turns it on), the toolbar offers "Add web page…", links
open the plain source, and a saved video gets no captions. The extension's transcript capture is
refused (`library.media.attachTranscript`): the bridge answers `code: "media_off"` and the panel
shows "Media is turned off in Key" with a hint and Retry (`capture-jobs.js`, state `off`); transcripts and annotations stay searchable and dormant. On
again, all of it returns. Core plugins that are packages have a switch in Settings › Plugins
(`isSwitchable`: app plugins, and core plugins under `plugins/<id>/`); core areas not moved yet
stay always on. The kernel already let core plugins be disabled (only kernel and shell are always on).

## 21. org.key.notes

Moved: the notes' host commands (`store_notes`, `store_note`, `store_note_save`, `store_note_meta`,
`store_note_delete`, now `crates/key-notes` through `register!`) and their five `note.*` actions
(now the manifest's, removed from key-actions with their tests; `note.delete` destructive; the
deprecated `library.note.*` names still alias them). A save indexes the note at once, with the
links its `[[` mentions and citations make, through the host's `library.indexer` seam
(`indexNote`, new). The `notes` table stays key-store's (search, links, smart queries, databases
and the link picker read it), like canvases. UI: the note editor (`ui/note-editor/`), the note tab
(`NotePage`), its library panel (`NoteLibrary`), the palette's New note and its ⌘⌥N (manifest
`contributes.keybindings`), a Help topic (`ui/help.ts`) and the editor's idle preload; their tests
(`tests/`). Its five commands' classes are in the manifest (`scheduling.commands`, all interactive
as before); the host's tables no longer name them. The activity bar's Notes is the library's
`pages` item: drawn as Notes while notes is on (an item's `look`, `contributions/activity.tsx`)
and as Pages, the sidebar's canvases and pages, while it is off; the person's order and hiding of
the old `org.key.notes/notes` carry over (`RENAMED_ACTIVITY`).

Like media (§20), notes is a core package and so has a switch in Settings › Plugins.

Seams. Notes provides `org.key.notes.editing` (`ui/api.ts`: the editor, its preload, what an editor
reads in a workspace (`noteSources`), the window's editable notes for review v2's note and HTML
inserts, and the shell's item links and plain text for older consumers). The shell's views that
show Markdown as notes do take the editor through it (`renderer/note-editing.tsx`): a source's
notes (hidden while off), a database row's body and a Markdown file (their Markdown in a plain
editor while off, saved unchanged), previews and embeds (plain text while off); the canvas's note
cards (plain text while off) too. It consumes `org.key.search.find` (the library panel and the @
menu's sections; without it no panel and plain section headers), `org.key.library.page` (a note
page's properties), `org.key.databases.properties` (definitions and the property sheet) and
`org.key.citations.works` (citation card details), all new and additive in those areas' renderer
plugins.

The shell's now: item links and drags (`renderer/item-link.ts`, from the editor's `types.ts`,
re-exported there), embeds' renderer point (`item-embeds.ts`), Markdown to plain text
(`markdown-plain-text.ts`), fuzzy matching (`fuzzy.ts`), the notes-changed events
(`note-events.ts`), the quote clipboard format (`quote-clipboard.ts`, the citations' before; the
PDF and web readers write it) and the citation link model every writing surface shares
(`office-kit/src/citations/model.ts` and `surface.ts`, ownership only). The `key-media://`
protocol (`main/note-media.ts`) is main's: it serves site icons, theme fonts and every view's
media. Notes has no main half.

Turned off: the note tab reads "Notes is turned off" with Turn on Notes, its actions and commands
are refused, Home, entity pages, the sidebar's Workspace list and its menus offer no New note and
list no notes (their places in folders are kept: `keepDormant`, `sidebar-tree.ts`), Send to offers
no note, links to notes describe them as turned off, review's Insert sheet has no Note target,
quick capture keeps typed text and says Notes is off. Notes stay, with their links, mentions and
citations, and are still found by search.

## 22. org.key.web

A core package, switchable as §20 sets out. Moved: web search's renderer half (`web-search.ts`, `WebResults`,
`WebPreview`, `WebAddButton`, `web-engines`), the saved page's reader (`WebPageReader`,
`WebReaderPanel`, `web-reader-references`, `web-anchors`, `web-highlight-markers`,
`web-page-open`), keeping a reference's web page (`source-web-page`), a browser tab's bar
(`BrowserBar`, `WebSaveButton`) and a web PDF's control (`WebPdfControl`), Key Settings › Web &
browser (`WebSearchSettings`, `BrowserSettings`, a contributed page right after Privacy &
network), the shapes the host answers with (`shared/web-search.ts` is `ui/web-hits.ts`,
`shared/web-filters.ts` is `ui/web-filters.ts`), the reader specimen (`specimen/`) and their tests.

- **Actions.** Twelve person-only `web.*` actions (`"target": "main"`): `web.providers`,
  `.search`, `.searchCancel`, `.merge`, `.filters` and the reader's `web.page.html`, `.page.fetch`,
  `web.reflow.document`, `.resource`, `.locate`, `.project` and `web.references.detect`. The
  package's `main/plugin.ts` runs each as the host command it was (`WEB_COMMANDS`; a merge goes in
  the binary frame, `MainPluginContext.invoke` takes `{ binary }`), except `web.page.html` and
  `.page.fetch`, which its saved pages run (below; they had been sent to the host, which never
  answered them, so the reader opened no saved page and Save web page did nothing). The renderer calls them from
  `ui/actions.ts`; it makes no raw `web_*`, `saved_page_*` or `store_web_*` call for the area. They
  are person-only because they were never in the public catalogue (`docs/api` is unchanged).
- **Stayed in the host and main.** The Rust (`crates/key-desktop-host/src/web_search`: providers,
  filters, merging, caching, the keyed fallback; `web_reflow_commands.rs`) stays the host's: it is
  also Find PDF, identifier lookups and the `web.openalex` and `web.identifiers` seams feeds and
  review use while web is off. Main's `main/web-search/` (routing the shell's raw `web_*` commands
  to that module: Find PDF through the person's browser, identifier lookups, adding works, and
  `web_options`, which `services/setup.ts` builds from it) is the kernel's with it (2026-12-03):
  PDF's Find PDF, the review's bulk full texts (`org.key.web.findPdf`) and the library reach it,
  and it keeps working while web is off; `web_find_pdf*`, `web_add_to_library`,
  `web_add_identifiers` and `web_read_identifiers` are the library's and Find PDF's.
- **Saved web pages are the package's main half** (2026-12-03): `main/web-sources.ts` (a browser
  tab's page saved to the library, a source's page fetched, a saved page's HTML for the reader)
  moved to the package. `main/plugin.ts` makes it over what the app lends (`org.key.shell.web`:
  the hosts, a tab's page by view id, the library changed, a page loaded off screen) and provides
  it as `org.key.web.pages` (`main/api.ts`); `main/shell-main.ts` reaches it there for the shell's
  `saved_page_*` commands and File › Save Page to Library (⌘D). Test: `tests/web-sources.test.ts`
  and the main half's case in `tests/disable.test.tsx`.
- **Seams it provides.** `org.key.web.search` (`ui/api.ts`: the hooks and parts the search page
  and the search picker draw web search with) and `org.key.web.reader` (open a saved page or a
  search hit in it, the Save web page offer, a web PDF's control), beside `org.key.web.browserBar`.
  A consumer that calls the seam's hooks draws its body again when the seam comes or goes
  (`key={webUi ? "web" : "local"}`), so its hooks stay the same while it is shown.
- **Seams it uses** (added, additively, by their providers): `org.key.pdf.reading` (reading mode,
  its popovers and preference), `org.key.pdf.find` (`findPdfAfterAdd`), `org.key.library.works`
  (Add to Inbox, library matches, a reader's cited works, adding a cited work),
  `org.key.library.annotations` (a highlight's text and uses), `org.key.citations.copy`
  (references and quotes to the clipboard, a cited work's card), `org.key.notes.editing`
  (`openNoteAt`), `org.key.search.text` (lit-up words, a reader's analysis) and
  `org.key.library.sourceMove` (`addWorkToLibrary`, `webLookEntry`), all through `ui/deps.tsx`,
  where each part draws or does nothing while its provider is off. The reader specimen loads the
  shell's plugin index for them.
- **Turned off.** Its actions are refused (`plugin_disabled`), main's handlers go; the search page
  has no Web pill and searches the workspace (the search picker no Online tab or "Search online"
  row), the reader's tab and panel, a browser tab's bar and Key Settings › Web & browser leave. A
  saved web page stays in the library as a plain source: its page offers no Read or Show on page
  and opens as its file; notes open it as a source; Find PDF still offers to save a page through
  the host's own copy. `org.key.web.pages` goes: File › Save Page to Library (⌘D) stays in the
  menu and says "Web is turned off in Settings › Plugins." (it saved the page before), and the
  shell's `saved_page_*` commands answer the same. Turning it on brings all of it back. Tests:
  `tests/disable.test.tsx` (5) and
  `crates/key-kernel/tests/web_package.rs` (2).

## 23. org.key.ai

A core package, switchable as §20 sets out. Moved: main's AI service (`main/ai/client.ts`,
`providers.ts`, `service.ts` are `main/`, its tests `tests/client.test.ts`), Key Settings › AI
assistant (`AiSetup`, a contributed page after Services & API keys) and its help texts
(`ui/help.ts`).

- **Actions.** Thirteen person-only `ai.*` actions (`"target": "main"`): `ai.status`,
  `.estimateCost`, `.describeFormula`, `.suggestTagMerges`; and the provider settings
  `ai.providers`, `.choose`, `.setKey`, `.removeKey`, `.setBaseUrl`, `.setModel`, `.test`,
  `.models`, `.openKeyPage`, which are also `shellOnly` (Key Settings, never a view).
  `main/plugin.ts` maps each to what answered the raw command before (`AI_COMMANDS`); the renderer
  calls them from `ui/actions.ts`.
- **Keys.** They stay in the kernel's sealed secret store. Main lends the plugin
  `org.key.shell.ai`: the settings file where it always was (`<userData>/ai-settings.json`, so
  nothing is lost), the store limited to `ai:<provider>` names (anything else throws), the
  browser and the status bar. The renderer sees whether a key is set and its last four characters.
- **Seams it provides.** `org.key.ai.completion` (main: `ask`, `status`, `ready`, `cost`), now
  provided by the plugin itself, so it leaves with it; and `org.key.ai.assist` (renderer: status,
  costs, a drafted formula, tag merges) for databases' formula builder and fill's sheet and
  cells, types in `ui/api.ts`.
- **Not AI's: the on-device models.** They serve search and PDF analysis, not AI providers, so they
  are the kernel's model store (§26) and keep running, with their settings, card and sidebar line,
  while this plugin is off.
- **Turned off.** Its actions are refused and main's handlers and `org.key.ai.completion` go;
  Settings › AI assistant leaves; a formula has no "Describe it in words"; fill's sheet says AI
  providers is turned off for AI recipes (rule recipes run), its driver and the review's AI actions
  answer the same, and the review draws no AI buttons. Keys and `ai-settings.json` stay. On again,
  all of it returns. Tests: `tests/disable.test.tsx` (4) and `crates/key-kernel/tests/ai_package.rs`
  (2).

## 24. org.key.files (core)

Moved: the host's `file_*` commands (text and table reads, the revision-fenced save, run plans and
runs, environments, the terminals) and the linked folders' `store_linked_*` commands into
`crates/key-linked-files` (`register!`, same names), whose instance holds the workspace's PTYs and
run environments (they were the host `Library`'s); its 23 `library.folder.*`, `library.file.*` and
`library.terminal.*` actions (now the manifest's; schemas unchanged, removed from key-actions and
its fixture; `library.file.write`, `.text.save` and `library.folder.unlink` destructive); the file
and terminal tabs, the text and code editor (CodeMirror, `editor-config`), the terminal (xterm),
runs, Open in, the sidebar's linked folders, a linked file's page and `linked-files` (`ui/`); the
watcher (`main/watcher.ts`, started and stopped by `main/plugin.ts`); the files specimen
(`specimen/`, built by `apps/key/files-specimen.vite.config.ts`) and `specimen/shell.ts` for the
`shell-files` shell specimen; their tests. Following the rule that native OS interfaces are the
kernel's and the features using them plugins (lead, follow-up): `key-files` keeps storage,
confinement and the raw PTY (`pty::Pty`: spawn in a folder, write, resize, bounded read, exit, kill
on drop); the terminal registry (owners, ids, limits, polling: `terminals.rs`), run plans
(`runner.rs`) and run environments (`environments.rs`) are the package's.

The data is the library's shared rows in key-store (`linked.rs`): search, links, backlinks,
duplicates and documents read them, so they stay there and the plugin answers the commands over
them. Documents are the library's and keep working while Files is off: `store_document_*`, the
Documents folder, a new `store_document_get` (`library.document.get`: a filed document by its
linked file's id, for the sidebar's filed documents and `[[` links to them) and
`store_document_listed` (main's workspace drop lists a copied document without the plugin). The
plugin reaches the indexer through `library.indexer` (`wake`, and a new `prioritize`) and a linked
PDF's source through `library.files` (`importFile`). All 23 of its commands schedule themselves
(`scheduling.commands`); `priority.rs` and `scheduler_host.rs` no longer name them, and the
library's file names, mirror and project-folder scans are declared in its own manifest the same way. Main's half follows the folders a
command changed through a new `MainPluginContext.onCommand` (the actions' completion hook and the
Documents folder call `MainPlugins.commandCompleted`) and watches `shownWorkspaces()` (new).

What the old manifest owned but is the library's moved there (`org.key.library`, confirmed by the lead):
file names and the readable mirror (Settings › Files, "Rename file…"), the Markdown export and its
status item, the window's file drop, the tracked-file sheet, `actions-files.ts`, `source-move` and
`source-move-look`, and their actions (`library.fileNames.*`, `.fileMirror.*`, `.entries.*`,
`.import.*`). The source move's seam is `org.key.library.sourceMove` now (literature and web use
it), so turning Files off never stops adding works. The layer baseline carries those files'
existing imports under the library's name.

Seams. The package provides `org.key.files.items` (`ui/api.ts`: `LinkedFolders`, `folders`, `file`,
`describe`, `open`), drawn by the library's Workspace section, item links and previews (shell
`item-actions`), the share sheet and Settings › Files. It uses `org.key.notes.editing` (the
formatted Markdown view, a linked PDF opened as a source), a new `org.key.office.documents`
(`isDocumentFile`, `isPresentationFile`, `openDocumentFile`) and `org.key.library.items` and a new
`org.key.library.files` (Finder drags and drops on a folder's rows), all in `ui/others.ts`.

Turned off: its actions and commands are refused and its instance ends every terminal; main's
watcher stops; the seam, the views and the sidebar's linked folders and "Link a folder…" leave; an
open file or terminal tab draws "Files and terminal is turned off" with **Turn on Files and
terminal** (a saved file tab is kept: `library.file.get` in `SAVED_TAB_READS`); file items are not
found, but a filed document still shows and opens in its editor through `library.document.get`.
Folder records stay dormant. On again, the watcher syncs each shown workspace's folders in full and
watches them, and all of it returns. Tests: `crates/key-linked-files/tests/lifecycle.rs` (2),
`tests/actions.rs` (3), `tests/host.rs` (2), `tests/disable.test.tsx` (5), `tests/watcher.test.ts`
(3) and the moved renderer tests.

## 25. org.key.metadata

Moved: the OpenAlex worker and its requests (the host's `openalex.rs`, now
`crates/key-metadata/src/lookups.rs`: lookups on import, on request and of older PDFs, Crossref and
Semantic Scholar title matches, cached metrics, citations by year, what a source cites, one work's
abstract, adding a cited work), "Update metadata…" and the retraction and correction notices with
their weekly recheck (the metadata half of the host's `hygiene.rs`, now `retractions.rs`), site,
journal and publisher icons for saved and previewed pages (the host's `site_icons.rs`, now
`icons.rs`), and an article's PDF address (`key-scholar-access`, now `pdf.rs` and `urls.rs`; the
crate is gone). `register!` answers the same host commands (`store_enrich`, `store_enrich_options`,
`store_key_usage`, `store_refresh`, `store_openalex_*`, `store_add_work`, `store_refresh_metadata`,
`store_apply_metadata`, `store_add_published`, `store_retractions`, `store_retractions_seen`,
`store_retraction_dismiss`, `store_retraction_check`) and the host's own `metadata_*` ways in. Its
twelve `metadata.*` actions are the manifest's (removed from key-actions; schemas unchanged; the
metrics actions run `metadata_refresh_source|person|venue`, which name the kind key-actions' adapters
added), plus `metadata.cited.fill` and `metadata.work.get`, which replace the renderer's last raw
`store_openalex_cited` and `store_openalex_work` calls. Its commands schedule themselves
(`scheduling.commands`); `priority.rs` and `scheduler_host.rs` no longer name them.

The data is the library's and stays in key-store behind its seams: what lookups store on sources,
people, venues and works (`openalex.rs`, `identify.rs`), field proposals and applying them
(`refresh.rs`), notices (`retractions.rs`) and icons (`icons.rs`, with `key-favicons`' store on disk),
because the library's lists, filters, sorting, formulas, pages and citations read them. Reading a
page's own metadata (`web_meta`: citation tags, JSON-LD, microdata) stays key-store's too: saving and
clipping use what the page provides while the plugin is off.

The host reaches the plugin through `lookups.rs` (`Lookups`: wake, focus, own lookups choice,
`auto`, `direct_pdf`, icons), which dispatches the plugin's `metadata_*` commands and does nothing
while it is off. It lends the plugin `web.openalex` (new `request`: one raw OpenAlex request through
web search's client), `library.events` (new: open views refresh), `library.files` (`wake`),
`library.indexer` (new `idle`) and `scheduler.jobs`; `metadata.openalex` (review's) and
`metadata.scholarAccess.directPdf` (access's) now forward to the plugin, and Find PDF's open-access
chain takes the PDF address through `WebSearch::direct_pdf`, bound by the host. The library's
pages of people, venues, topics and tags (`entity_commands.rs`) and the duplicate count
(`hygiene.rs`) stay the host's. The references' resolver (`scholarly_resolver.rs`) asks nothing while
the plugin is off and answers from its cache.

UI. The package provides `org.key.metadata.lookups` (`ui/api.ts`: `action`, its typed actions).
The field review sheet (`MetadataUpdateSheet.tsx`), the notices (`source-notices.tsx`), the
references list (`work-references.tsx`) and `library-hygiene.ts` are the library's: the sheet is also
the source move's conflict review, and the notices, references and fields show what was found while
the plugin is off. Through the seam they offer Look up, Look up again, Update metadata…, Check for
retraction(s), Refresh from OpenAlex, citations by year, filling a reference list's titles, a cited
work's abstract, the status bar's "N newly retracted" and Dismiss; without it they draw none of
these. `retractionOf` and `NOTICE_LABEL` moved to `library-api.ts` and `stepJournal` to
`actions-library.ts` (re-exported from `library-hygiene.ts`), so the citations, notes and databases
no longer import a plugin's file. Main's half (`main/plugin.ts`) tells running hosts the lookups'
options (automatic lookups, polite-pool address, the OpenAlex key) when the plugin starts. A Help
topic (`metadata`, `ui/help.ts`); the sheet's and the notice's explanations stay the shell's.

Turned off: its actions and commands are refused; its two jobs leave the scheduler; no
icon is fetched; a page preview uses the page alone (no registry lookup, no icon); Find PDF goes
without the PDF address and access says none; the references' resolver asks nothing; review's
OpenAlex requests through `metadata.openalex` are refused. Sources keep their fields, flags, notices
and icons; the source page shows the notice without Dismiss and no OpenAlex row when nothing was
found. On again, main re-sends the options and the jobs are back on the ledger.

Background work is the kernel scheduler's (the follow-up): manifest jobs, all `grace: "none"`
so they keep the old threads' timing. `lookups` (`metadata.lookups.run`, every 30 s) looks sources
up one at a time for up to 15 seconds a run and answers its own pace (`nextRunInMs`): a second
while more waits or something asked meanwhile, four seconds while older PDFs wait, else 30; a run
with nothing to do answers after one query. A source added, edited or opened asks for a run now:
the plugin's `Lookups::wake` calls the host's `scheduler.jobs` `runNow`, the host emits
`scheduler.job.run` and main passes it to the kernel as the plugin's `scheduler.job.run`
(`scheduler-bridge.ts`); one request is outstanding at a time, and a wake during a run makes that
run ask for the next at once. Without the kernel's ledger (a host on its own, tests) the plugin
runs once on a thread instead. `retractions` (`metadata.retraction.recheck`, first after 120 s,
then its own pace: 30 s while DOIs are due, half an hour once none is, five minutes while lookups
are off or indexing is busy) rechecks up to 25 DOIs a run. `icons` (`metadata.icons.sweep`, ten
minutes after opening, then daily, at idle priority) sweeps the shared site icon store
(key-favicons `IconStore::sweep`, key-store `Store::sweep_icons`): the workspace forgets uses of
icons whose files are gone (the type icon shows and the next save or refresh fetches the icon
again), drops icon rows nothing uses, marks its own icons as in use, and removes icons no
workspace has marked for 180 days. The jobs show in the activity monitor and pause there. The Update metadata sheet is as tall as what it lists (its frame had
`.key-ui-root`'s full height).

## 26. The on-device model store (a kernel service)

The models search and PDF analysis run on this Mac (the search, reader search and PDF layout
models) are kept by a kernel service, as safe HTTP is: `crates/key-models`, owned by
`org.key.kernel` (`owns.crates`). Search (`key-embed`) and PDF analysis
(org.key.pdf's layout helper and the indexer) find, request, download and load their models through it
and read its progress; nothing of it belongs to a plugin that can be turned off.

- **Scheduling.** A download the store starts by itself (on first need, or a retry) runs through
  the kernel's scheduler: `key_models::set_scheduler`, which the host sets at start
  (`models_commands::schedule_downloads`), runs each attempt in a background slot of the kernel's
  ledger (`scheduler_host::background`), booked to the plugin the model serves
  (`key_models::used_by`: the search models to org.key.search, the layout model to org.key.pdf), so
  it waits while that plugin is paused, under battery or load. One the person asks for (Download,
  Retry in Settings) starts at once. Tested in key-models
  (`automatic_downloads_go_through_the_kernels_scheduler_and_the_persons_start_at_once`).
- **Actions.** The kernel's `models.list`, `.download`, `.remove`, `.import` (key-actions
  `models.rs`, owned by `org.key.kernel` as `models.*`), over the host's `store_models` and
  `store_model_*` commands (`models_commands.rs`). They are in the public catalogue
  (`docs/api`: 715 actions and tools).
- **UI.** The shell's: Settings › Search & indexing's "On-device models" group (`models-ui.tsx`,
  `models.css`), the download card on Home and in the library (`model-progress.tsx`), Onboarding's
  choice, and the sidebar's model line, contributed by search (`plugins/org.key.search/ui/index.tsx`).
  Their help texts (`model.download`, `model.sources`) are the shell's. All of it stays with AI
  providers off (`settings-search-ai-off` specimen).

## 27. org.key.citations

A core package, switchable as §20 sets out. Moved: `key-cite` (the CSL engine, styles, public
citation links, the reference check) and `key-biblio` (every bibliography format, import and
export) into `crates/`, and a new `key-citations` crate answering the host's `store_cite_*`,
`store_cited_in`, `store_biblio_*` and `store_citation_key*` commands (`register!`, same names),
with its 26 typed actions (`library.cite.*`, `library.bibliography.*`, `library.citationKey.*`,
now the manifest's; schemas and destructive facts unchanged; removed from key-actions) and their
classes in `scheduling.commands`. The citation-key watcher is the instance's: main's half
(`main/plugin.ts`) starts it with each host (a host prelude, like BibTeX files' auto-export), it
first makes keys for sources added while the plugin was off, and stops with it. The renderer half
(`ui/`): Key Settings › Citations (a contributed page after Workspaces), the workspace's style and
the key pattern (sections of the library's Citations & export page, which BibTeX files' automatic
exports share and which hides only while both are off), the import and export sheets, the
citation-link host, the citation finder, a help topic (`ui/help.ts`) and ⌘⇧C, ⌘⇧A in the manifest.

- **Seams it provides** (`ui/api.ts`): `org.key.citations.copy` (render citations, references and
  in-text citations, the clipboard, public links, prepared references for drags, a cited work's
  card), `.export` (the sheets, formats and which dropped files are bibliographies), `.works`,
  `.finder` (the citation finder and the search picker's cite query) and `.keys`. The shell reads
  them through `renderer/contributions/citations.ts`. It uses `org.key.search.picker` (new, the
  search picker for the finder) and `org.key.library.sourceMove`.
- **Host bridge.** The host's own areas ask the package by command (`crates/key-desktop-host/src/
  citations.rs`): a source's reference and a public link's items for the files area's Markdown
  export (which moved to the host's `file_export`, with file naming and the mirror folder), a
  CSL-JSON record for the source move, a file's records for `bibtex.records`. The package reads the
  workspace's style through the host seam `workspace.settings`. `register!`'s `workspace` list hands
  the caller's workspace to the actions that make public links.
- **Stayed.** Citation keys and the sources' rows are key-store's (lists, filters, formulas and the
  .bib, Zotero and EndNote syncs read them). `key-bibsync` links key-biblio for its span-level .bib
  editing, so BibTeX files keep working while Citations is off. The citation link site
  (`sites/cite`) is outside the app.
- **Turned off.** Its actions and commands are refused; Key Settings › Citations, the style and key
  sections, the sheets, the item menu's Copy reference and Copy in-text citation, the palette's
  and ⌘⇧C/⌘⇧A, Share's references and bibliography, the selection's and source page's Cite and
  export buttons, Export… in the library and Insert citation in notes and documents leave; a copy
  command already under way and the Add sheet's library-file import say Citations is off. Notes and
  documents keep their citations' last text and links, links copy as Key's own addresses, the
  Markdown export leaves out reference lines, a CSL record is added from its plain fields, and the
  browser add-on is told it cannot cite. Keys and installed styles stay. On again, all of it
  returns. Tests: `tests/disable.test.tsx` (4), `crates/key-citations/tests/lifecycle.rs` (3) and
  `tests/host.rs` (3).

## 28. org.key.pdf (core)

Moved: the PDF engine and its libraries into `plugins/org.key.pdf/crates/`: `key-pdf-core`,
`key-pdf-runtime`, `key-pdfium`, `key-sidecar-store` (`git mv`, still members of the root
workspace) and the new runtime crate `key-pdf` (`register!`): the engine owner that was in the
host's `backend.rs` (`engine.rs`) and its supervised helper process (`process.rs`, the host's
`native_process.rs`). The reader (the old Tauri app's `apps/key/src`) is the package's
`ui/reader` (`@key-reader` points there). The Tauri app itself is gone (2026-12-02, the user's
call): every command it served is the desktop host's or the engine's, the reader modules only its
own window used (its tab bar, panels, stress pages, the HEPR benchmark, the Tauri engine bridge) went
with it, the reader's tests are `tests/reader/`, its records are `docs/reader/`, and the Rust
binaries build into `target/backend` (was `apps/key/src-tauri/target`). The renderer's reader (`PdfReader`, `ReadingMode`, `ReaderPanel`,
`PdfRail`, `reader-chrome`, `reading-preference`), Find PDF (`find-pdf`, `find-pdf-results`,
`FindPdfBanner`) with their stylesheets are `ui/`; `renderer/plugins/pdf.tsx` is `ui/index.tsx`; a
PDF tab's page is `ui/window.tsx` (`renderer/pdf.html`, the shell's native view, loads it); their
tests are `tests/`.

**The split.** The OS's native interfaces stay the kernel's (the window, the native view a PDF tab
draws in and its frame, `ui.content.setFrame`; files, dialogs, printing). The engine is a library
(PDFium and Key's code over it) and lives in the package. It runs as before in a helper process
(`--key-interactive-pdf-helper`, started by the host binary: `NativePlugin.helper`, new in
key-plugin, lets a package claim its own helper argument). The layout helper is the package's
too (2026-12-02): `crates/key-pdf/src/layout.rs` answers `--key-layout-helper INPUT OUTPUT
[--model PATH]` (a document's blocks, pages and Markdown as key-reflow's `Layout`) and
`--key-layout-regions` (the layout model alone on some pages, for reading mode), over
`crates/opendataloader-pdf-rs` (moved from `crates/`, still its own workspace, excluded from the
root; the layout model's ONNX runtime is its `onnx` feature). The host starts it from its own
executable and supervises it (`crates/key-desktop-host/src/layout_helper.rs`, key-scheduler's
`helper::supervise`: a stall or the 10-minute limit ends it, background analysis is frozen while
the person reads); search reaches it through the `pdf.text` seam. Each helper holds the layout
model (about 1 GB), so at most one runs for the person (the opened document, reading mode's near
pages) and one for background work (bulk indexing, far pages); others wait for a slot. Background
helpers start clamped to utility QoS (`taskpolicy -c utility`: measured, a child process and the
threads a thread starts run at the default QoS, whatever their parent's, so the layout model's
threads ran on the performance cores). A document the person moved on from (they opened another)
is demoted while its helper runs (`pdf.text`'s `layoutClass`, `layout_helper::set_class`): it
lowers itself (nice 10, its worker thread to utility, through the class file it reads per page),
is frozen while the person reads, and is the one background helper that runs (bulk analysis is
frozen until it is done), so nothing it did is lost; its slot is free for the next document.

**The engine's queue.** One PDFium owner serves the reader and background work, with two lanes
(`engine.rs` `RequestQueue`): the reader's commands (`native_*`) and `pdf_engine` asked at
foreground or better go first; the indexer (which asks through `pdf.text` at visible at best),
the reference worker and on-screen rows wait, and a background request waiting 1 s goes next.
A find (`native_search`) stops between pages when a newer find in the same document arrives or
the reader's request is superseded (`$supersede: find:<document>`, `key_store::cancel`); a
superseded find is not searched again in the reader's own text. The older extraction helper
(`--key-preprocess-helper`, `import_native_extraction`) went with key-processing (§29).

**Seams.** The engine's shapes are key-store's (`key_store::pdf`: the page, text, search and
analysis DTOs, `EngineRequest`/`EngineReply` and their frame). The host reaches the engine through
the package's `pdf_engine` command (`key_plugin::Plugins::call`, new: bytes in, JSON or bytes out;
`crates/key-desktop-host/src/pdf_engine.rs`): the reader's companion (references, analysis),
disposable and web PDFs, reflow and search's fallback text all
ask it. Search indexes PDFs with its own layout analysis and asks the engine only for that
fallback; review's full texts and marks, metadata's PDF address, access, the reading list's page
progress, media and notes embeds and the extension's PDF capture reach PDF through the library's
rows (annotations stay in key-store's shared `annotations` table, `library_*_annotations` stay the
library's) or the shell's native view, never the package's files. Renderer: `org.key.pdf.find`
(`ui/api.ts`: Find PDF for one source or many, the bulk run as a store, the extension hint, the
results list; the library's pages reach it through the shell's `renderer/pdf-finder.ts`) and
`org.key.pdf.reading` (reading mode, the Find PDF banner, the reader itself, lazily). The reader
reaches the library (`org.key.library.works`: the cited works, `ReferenceAside` (new), adding a
cited work; `org.key.library.annotations`: a highlight's uses) and search
(`org.key.search.text`: the analysis status) through `ui/deps.tsx`. A PDF tab's page loads the
plugin index after its first paint, so those seams (and web's PDF control, which the tab never had
since web moved) are there as in the main window.

**The per-frame exception.** The reader's raw page commands (`native_open_buffer`,
`native_render`, `native_text`, `native_search`, `native_hibernate`, `native_close`,
`native_cancel_render`) stay host commands, owned and answered by the package
(`scheduling.commands`: interactive), not typed actions: they run per frame with pixels as binary
replies, and a typed action's JSON round trip and policy check would cost every frame. They are
refused by name while PDF is off, like every package command.

Turned off: the engine stops and every page command and `pdf_engine` answer "PDF is turned off in
Settings › Plugins"; a PDF tab keeps its place and shows "PDF is turned off" with **Open with PDF**
(turns it on; the reader comes back and reopens the document); PDF sources stay in the library
with their highlights and annotations, which stay listed and found where search indexed them;
every Find PDF button, the bulk run, "Find PDFs after adding" and the reader's docked panel go.
On again, all of it returns. A PDF tab opened while off shows that from its first paint (main
opens it with `?pdf=off`); Workspace Settings' "Find PDFs automatically" is disabled and says why.
Adding a PDF from a web address (`main/download-pdf.ts`) is the library's and works while PDF is
off.

**Main half** (2026-12-03). Find PDF's pages (`main/find-pdf-pages.ts`, moved from the app: what
a publisher's page offers when Find PDF lands there, read by the host's `web_landing_page`, and
the page's snapshot kept for the attempt, folded into the PDF's structure or saved as the source's
full text) are the package's `main/plugin.ts`'s: it makes them over what the app lends
(`org.key.shell.findPdf`: the scratch folder, the hosts, the banners told a snapshot was kept) and
provides them as `org.key.pdf.findPages` (`main/api.ts`). `main/shell-main.ts` keeps the tabs, the
banner's state and its buttons and asks the seam at each use. A snapshot of a page for the review
(`saved_page_capture` from a tab or an address) is the browser's (`BrowserService.captureToFile`,
`browser/snapshot.ts`) and works while PDF is off. Turned off, the seam goes: a tab on a
publisher's page reads nothing in it and keeps no snapshot (its banner, PDF's UI, is gone anyway),
a PDF fetched in such a tab is attached without the page's structure hints, `find_pdf_page`
answers that none is kept, saving or deleting a kept page says "PDF is turned off in Settings ›
Plugins.", a page from the person's browser is not kept for Find PDF, and kept snapshots wait on
disk (not cleaned) until PDF is on again.
Tests: `crates/key-pdf/tests/lifecycle.rs` (kernel and host), `tests/main-disable.test.ts` (2: the
seam over the app's services, off and on again, the kept page read again; no start without them),
`tests/host.rs` (over the real host: page commands through the package, refused while off, the
stored analysis read back), `tests/disable.test.tsx` (renderer).

## 29. org.key.search (core)

A core package, switchable as §20 sets out. Moved: `key-index` (the indexer: reading, layout
analysis, chunking, embedding, notes' passages, identifying and backfilling older PDFs) and
`key-embed` (the on-device search model's runtime) into `plugins/org.key.search/crates/` (`git mv`,
each its own workspace now), and a new runtime crate `key-search` (`register!`) answering the
host's `store_search`, `store_find`, `store_index_*`, `store_analysis`, `store_analysis_options`,
`store_markdown` and `store_reanalyze` commands (same names) and the host's own `search_*` ways in.
Its instance runs the indexer: it starts with the host, ends with `Instance::stop` (the indexer
stops, the embedder unloads, `key_embed::shutdown`), and the host's exit now stops every package
(`Plugins::stop_all`, new) instead of calling key-embed. Its nine typed actions are the manifest's
(`library.find`, `search.index.status`, `.control`, `.prioritize`, `search.analysis.get`,
`.options`, `.markdown`, `.rerun`, and new `search.index.run`), schemas unchanged, removed from
key-actions with their tests; the deprecated `library.index.*` names still alias them. The renderer
half (`ui/`): the search tab, the search window (⌘P, ⌘⇧F, ⌘K), the search picker, the search
field's suggestions, the result sections and highlighting, indexing's banner, panel and status bar
item, a source's analysis progress, the reader's analysis status, a help topic (`ui/help.ts`,
`search.what`) and ⌘⇧F in the manifest (`contributes.keybindings`; the shell's `search` command
keeps its id, owned by search now).

- **Indexing is a manifest job.** `scheduling.jobs`: `index` every 60 s (background) runs
  `search.index.run`, which wakes the indexer; the indexer's own 60 s wait stays as the fallback.
  Its commands' classes are `scheduling.commands` (`store_search`, `store_find`,
  `store_index_control` interactive, `search_index_status` visible, `store_index_priority` and
  `search_index_run` background, `store_reanalyze` slow); `priority.rs` and `scheduler_host.rs` no
  longer name them. Its model downloads are booked to it by the kernel's model store (§26), which
  stays a kernel service.
- **What stayed.** The passages, vectors, structure and the query engine with its ranking
  (key-store `search.rs`, `find.rs`, `full_text.rs`, `structure.rs`) are the library's shared rows:
  media, notes, links, reflow and the library's pages read them. Reflow, reading mode's regions,
  web pages' reflow, landing pages and HTML alignment left key-index for a new kernel crate,
  `crates/key-reflow` (with the `Layout` shapes), because reading mode and saved web pages need them
  while Search is off. A note's links (`note_links`, `parse_href`, the note fences) moved to
  key-store (`note_links.rs`), so links and backlinks are recorded while Search is off.
- **The older pipeline, retired (2026-12-02, the user's call).** `key-semantic-search`
  (Frankensearch keyword and vector index, its own chunking, embedder and native analysis) and
  `key-processing` (its job runner, helper processes and memory-pressure limits) are deleted;
  `opendataloader-pdf-rs` moved to org.key.pdf (§28). Where each part lives now:
  - *The library's passage search* (`global_search`, `global_search_page`, LibraryHome's and
    Search everything's hits in `main/workspaces.ts`) is this package's
    (`crates/key-search/src/library_search.rs`): key-store's keyword and vector passages ranked
    together (`Store::search`), flattened into the older hit shape (`id`, `documentId`,
    `documentHash`, `documentTitle`, `page`, `text`, `targetText`, `score`, plus `snippet`),
    filtered as before (project through the `library.search` seam's new `projectHashes`,
    hashes, Trash, years, author, tag, collection, highlights, properties, status, details),
    paged 30 at a time for five minutes, up to 1,000. Refused while Search is off. Quoted text
    now ranks passages with the phrase as written first (key-store `fts_phrases`), and the
    keyword index has stems as the older engine did (key-store `stem.rs`, Snowball through
    `rust-stemmers`, MIT): `chunks_stem` and `sources_stem` beside `chunks_fts` and
    `sources_fts`, in the source's `language` when known, else the language its text reads as;
    a query matches in English and in its own language. The words as written and the stems are
    two keyword lists fused by rank (stems at half weight), so "medics" still beats "medical".
    A metadata lift is scaled by the share of the query the fields have (squared), and a hit's
    breadth credit counts its best ten passages. On the 39-query comparison every category
    matches or beats the older engine with the layout model on and off (MRR 0.96 and 0.95
    against 0.86; semantic 1.00 as before). Older libraries get the stems from the indexer's
    idle loop (`Store::backfill_stems`, meta `stemIndex`).
  - *The document list* (`semantic_library`, `semantic_library_page`,
    `library_removed_documents`, `library.document.list`) keeps its names and shape and is the
    host's (`legacy_library.rs`), read from key-store's sources, Search on or off: the status is
    key-store's index status (`ready` → `indexed`, `missing` → `needs_source`, and so on).
  - *Older documents* (key-library's `library.sqlite3` and `sources/`) are adopted into
    key-store once per workspace (`legacy-documents-adopted`): the managed PDF linked in place,
    title, year, authors, tags, collections, properties and the Trash carried over, origin
    `legacy-library`. A PDF opened by bytes, a project folder's scan, the companion and
    processing control adopt theirs at once. Search then indexes them like any PDF. A removed
    document goes to the Trash (never on the Library page); one whose PDF is not there comes
    over in the library's missing-file state (linked where its managed copy belongs, `missing`,
    "The linked file was moved or deleted") and is read once the PDF is back.
  - *The old index goes* once Search has settled every adopted document (checked every
    minute): Frankensearch's folder, its generations and publications and the passage
    embeddings (key-library `retire.rs`, event `frankensearch-retired`). PDFs, records,
    annotations, passages and blocks stay.
  - *Background work* is the kernel scheduler's: the companion analysis and the reference
    lookups run on `key_scheduler::queue::WorkQueue` (a cap, dedupe by document and stage, the
    document the person opened first, aging, a panic caught per job), each job in a ledger slot
    (`scheduler_host::background`: memory and thermal pressure, a paused plugin). Reading
    (`processing_interaction`, kept) holds background queues back and freezes background
    layout helpers (`Live::reading`, `key_store::priority::reading`). The old 384 MB-per-worker
    and CPU-load limits are replaced by the ledger's pressure policy.
  - *UX first* (2026-12-03). Bulk embedding sends no batch while the person reads
    (`key_index::wait_for_turn` before every request; up to 2 s for a user action), with no
    250 ms cap: the scheduler's one-second slices in a long scroll keep it from starving. The bulk
    llama-server runs with a 2,048-token physical batch (`KEY_EMBED_BULK_UBATCH`; the shared
    server keeps 8,192), so one GPU job is about a quarter as long; vectors are the same (cosine
    1.000000 against the shared server's). It starts clamped to utility QoS, and under memory
    pressure (the kernel's pressure level, as `signals::Memory`) it is not started, or stopped,
    and bulk work shares the search server. The search model loads on a thread of its own
    (`key_index::Loader`, one loader, retried 30 s after a failure): a search asks without
    waiting and goes by keywords until the model is there, and a query vector that takes over
    400 ms (`key_embed::QUERY_TIMEOUT`) is dropped for keywords; a lost server is brought back
    in the background. The shared server is not started with the host (a host may run only
    for a background sync): a search field's focus (`search.index.control {action: "warm"}`,
    at most every 30 s), a query or vector work starts it. The host that started it stops it
    after `key_embed::SEARCH_IDLE` (3 min) without a query or batch from any host (each host
    touches `.server.used` beside `.server.json`); starting it again takes 0.6–0.7 s to the
    first answer (4.5 s with the model file out of the disk cache), and it holds about 110 MiB.
    llama-server's own `--sleep-idle-seconds` was measured and not used: asleep it still holds
    93 of its 107 MiB. A document's class is looked at while it is indexed (`current_class`:
    the last opened one is foreground, one the person moved on from is background), for its
    layout helper and for each batch of its vectors. Tests: key-index `loader.rs`, key-search
    `tests/model_loading.rs` (a stand-in llama-server), key-desktop-host `layout_helper.rs`,
    key-pdf `engine.rs`, key-scheduler `tests/ledger.rs`.
  - *Gone with no caller:* `preprocess_paper`, `preprocess_paper_disposable` and the
    `semanticOnnx` flag. `library_prioritize` and `processing_interaction` stay as names.
- **Main half** (2026-12-03). `main/plugin.ts` provides `org.key.search.main` (`main/api.ts`:
  `reindex`, `analysisOptions`, `analysis`, `reanalyze`), which runs the package's own
  `store_index_control`, `store_analysis_options`, `store_analysis` and `store_reanalyze` with
  `context.invoke`; `main/shell-main.ts` (a saved document read again, Settings' layout model, the
  reader's analysis and Re-run) asks it at each use and names none of them. Off: nothing is read
  again, the reader's analysis is null and Re-run says "Search is turned off in Settings ›
  Plugins" without asking the host (the host refused them before, with the same words). Result
  tabs' placement (`placeSearchResultTab`, `placeSearchResultBeside`, was
  `shared/search-preview-model.ts`, search-owned) is the shell's `shared/tab-model.ts`: it is the
  tab model's (a tab after or beside another, reused), main's search navigation is window state,
  and nothing in it is Search's. Test: `tests/main-disable.test.ts` (1), `shared/tab-model-results.test.ts`.
- **Seams it uses.** The host lends it `pdf.text` (`crates/key-desktop-host/src/search.rs`: a PDF's
  page text and document info from the engine (`pdf_engine`), the layout helper with its live
  progress, a document's text from the office engine) and `library.search` (`find`: the search
  everywhere over the library, the workspace's pages and database rows; `status`: the library's
  counts, references, enrichment, backfill and power; `focusReferences`). It reaches the host's
  areas through no file of theirs. In the renderer it uses `org.key.library.filters` (new: the
  fields, the filter builder, the host's reading of a query), `org.key.library.page` (+
  `ItemDetail`, Quick Look's detail pane), `org.key.library.sourceMove` and `org.key.pdf.find`,
  all in `ui/deps.tsx`.
- **Seams it provides** (`ui/api.ts`): `org.key.search.find` (+ `collapsedGroups`, `GROUPS`,
  `searchTitles`, `searchAll`), `.picker`, `.text` (+ `Snippet`, `queryPattern`, `filterTerms`,
  `hasMatch`), and new `.activity` (indexing's banner and panel, a row's ring, a source's
  progress, Home's found-work details), `.palette` (the palette's results) and `.popup` (the search
  window, a search opened as a tab). The shell reads them through `renderer/contributions/search.tsx`,
  whose hooks keep the same hooks while the plugin comes and goes. The host reaches the package
  through `SearchIndex` (`search.rs`: wake, prioritize, hold on battery, index a note, a model
  ready or removed, indexing's status), which asks only while Search is on.
- **The library's status.** The shell's status poll asks `library.status.get` (new, the library's,
  `store_status`): the library's parts with indexing's merged in while Search is on, and
  `model: null, busy: false, activity: null` while it is off. `search.index.status` answers the
  same shape.
- **Turned off.** Its actions and commands are refused ("Search is turned off in Settings ›
  Plugins"); the indexer stops and nothing is read, analysed or embedded (a PDF added meanwhile is
  identified and analysed once Search is on again). The search tab keeps its place and shows
  "Search is turned off" with **Turn on Search**; the activity bar's Search, the status bar's work
  item, the sidebar's model line, Open quickly and Search everything (and ⌘P, ⌘⇧F) leave; ⌘K
  still lists and runs every command, and says Search is off when nothing matches. Words are no
  longer lit up (plain text), the note pickers and `[[` find nothing, indexing shows no progress,
  the library's search says why it did not finish, a reader shows no analysis. The index stays on
  disk, dormant; on again, all of it returns and indexing picks up where it was. Tests:
  `crates/key-search/tests/lifecycle.rs` (4, one for the catch-up), `tests/actions.rs` (4), `tests/host.rs` (2, one
  moved from the host's inbox test), `tests/disable.test.tsx` (3) and the search tab's placeholder
  in `contributions/plugin-off-view.test.tsx`.

## 30. org.key.office (core)

A core package, switchable as §20 sets out; its name is Office. Moved into `plugins/org.key.office`:

- **The engine.** `crates/key-office` (`git mv`): the kit, docx, pptx, macspell, actions and host
  crates, still one Cargo workspace of their own, built into the `key-office-host` binary by
  `scripts/build-backend.mjs`. Its Cargo.toml says `[workspace.metadata.key-plugin] process =
  "key-office-host"`, so `tools/plugin-packages.mjs` (which now reads that table as well as
  `[package.metadata.key-plugin]`) does not link it into the workspace host: the host runs
  only its `tests/host.rs`, which that tool now registers for process packages too.
- **The forks stay in `vendor/`.** `vendor/key-docx` (WordCraft) and `vendor/key-pptx` (DeckCraft)
  are submodules beside pdfium. Their version record (`vendor/upstream.json`), patch series and
  update script (`tools/vendor-update.mjs`) are unchanged; only paths changed, and
  `vendor-update.mjs check craft-libs` passes.
- **The UI packages.** `@key/docx-ui`, `@key/pptx-ui` and `@key/office-kit` are now `ui/docx-ui`,
  `ui/pptx-ui` and `ui/office-kit`. They are no longer npm workspaces: the aliases point at the
  folders, their tests run in the app's vitest, and their browser harnesses are the app's
  `npm run dev:docx` and `dev:pptx` (`docx-dev.vite.config.ts`, `pptx-dev.vite.config.ts`).
- **The renderer half.** `renderer/plugins/office.tsx` is now `ui/index.tsx`, and
  `renderer/office/*` and `renderer/show/` are `ui/`. The renderer half holds the document tab,
  the slide show (a workspaceless `show` view at `index.html#view/show`, was `#show`), the
  inspector's Document section (it was in `Inspector.tsx`), the citations pane and card, the work
  details, and the transport and reveal.
- **The main half.** `office-host.ts`, `office-actions.ts`, `document-files.ts` and
  `slide-show.ts` are now `main/`.
- **Tests.** The moved tests are in `tests/`.

**The split.** Some pieces stay outside the package because the shell and the kernel use them
whether Office is on or off:

- **Which files are documents** is Key's own: the kernel's `shared/document-kinds.ts` (extensions,
  `officeKind`, `READ_ONLY_DOCUMENT`; main reads it) and the shell's `renderer/open-file.ts` (`isDocumentFile`,
  `openDocumentFile`, `openFile`). The library, linked folders, drops and Finder's Open use them
  while Office is off.
- **Printing a PDF** is the kernel's (`main/document-print.ts`), because Share's print of a PDF
  needs it.
- **The citation model** of a writing surface is the shell's (`renderer/citation-model/`:
  `model.ts`, `surface.ts` and the card store `work-cards.ts`), because notes use it too. The
  kit's `citations/model.ts` and `surface.ts` re-export it.
- **Public citation links** (`key://` and https deep links, their metadata) were key-cite's
  `links.rs`, which the kit compiled by `#[path]`. They are now the kernel crate
  `crates/key-citation-links`. key-cite re-exports it as `links`, and the kit and
  `sites/cite/office-link-tests` depend on it.

**Main.** `main/plugin.ts` starts Office's main half: the engine, the office actions, documents'
files and slide shows. It starts them from what the app lends it through `org.key.shell.documents`
(`main/api.ts`: the engine's binary and recovery folder, Key's spelling, the library, documents'
tabs and windows), which `main/shell-main.ts` provides before the plugins activate. It then provides
them as `org.key.office.main`. Its modules load when it starts (dynamic imports in `startOffice`): the
app's plugin list loads every main half, and Office's need Electron's windows, dialogs and IPC only
once it runs.

- **Documents' tabs are Office's** (`main/document-tabs.ts`, modular closeout): opening a file in
  its tab or a new untitled one, File › New Document, New Presentation and Open Document… (menu
  slot `file.open`), Print Document…, Print Presentation, Export Document and Export Presentation
  (`file.share`), Save and Save As and closing a tab with what is left to save (`content
  ("document")`), unsaved copies reopened after a crash, recovery copies, slide shows from a tab,
  Share's files and Export for Zotero / Word / Plain, the shell's document tab actions
  (`open-document`, `choose-document`, `save-document`, `autosave-document`, `document-recovery`,
  `print-document`, `start-show`, `share-office-export`, `export-document`) and the editors' IPC
  (`key:docx-connect`, `key:docx-available`, `key:office-actions`, `key:office-action`), all
  through the main-plugin points (§5). The app lends its tabs and windows as `tabs` in
  `org.key.shell.documents` (`DocumentTabServices`); the shell keeps a document tab's identity
  (`documentKey`, its kind) for restoring tabs. Labels, menus and channels are unchanged.
- `main/shell-main.ts` reaches the rest only through facades over that seam (`officeHost`,
  `officeActions`, which the kernel's `main/index.ts` builds for the action catalogue and lends it,
  `documents`, `officeTabs`). Turned off, the engine is not there and has nothing
  open, the office actions are none, the menu entries, tab actions and IPC handlers are gone, and
  closing a document tab has nothing to save (the stop saved each document and clears the tabs'
  unsaved marks). The editors' IPC now has no handler while off rather than answering "none":
  nothing asks then, since document tabs show Turn on Office.
- What needs the engine says "Office is turned off in Settings › Plugins."
- The plugin's stop does the following:
  - ends every slide show and takes its IPC handlers away;
  - saves and closes each open document, then ends the engine for good (`shutdown({final})`);
  - drops every window's port (`OfficeHost.disconnectAll`, new).
- Quitting runs that stop with the other plugins'.
- Turned on again, a new main half takes the same place.

**Seams.** Office provides these renderer seams in `ui/index.tsx`:

- `org.key.office.editors`: unchanged.
- `org.key.office.documents`: opening a document in its tab. The shell's `open-file.ts` and
  org.key.files ask for it.
- `org.key.office.citations` (new): the Citations pane and the card over a cited work, for a
  note's citations (`renderer/note-citations.tsx`).

It asks other areas through `ui/deps.tsx`:

- **Notes** (`org.key.notes.editing`): `noteSources`' library search and source opening.
- **The library** (`org.key.library.works`, extended with `WorkAside`, `webResultOf` and
  `chooseCollections`): the cited-work aside, the Inbox state and the collection chooser.
- **The source move** (`org.key.library.sourceMove`, extended with `candidateFromCsl`).
- **Citations:** through the shell's `contributions/citations.ts`, as before.

**Turned off.** The kernel refuses Office's own actions (`office.document.*`, `office.text.*`,
`office.slide.*`, `office.style.apply`, `office.citation.*`, `office.bibliography.*`). Its
engine-level names (`office.engine.*`, `office.batch.run`, `office.host.capabilities`) are the
kernel's, so they still route to main, which answers that Office is off.

What the person sees:

- **Document tabs.** A tab keeps its place and shows "Office is turned off" with **Turn on
  Office**, and the window's port to the engine is let go (`ui/transport.ts`).
- **Opening documents.** Documents stay on disk and in the library, with the same identity
  (`library.document.*` keep answering). They open in their default app (the library, linked
  folders, Finder and drops).
- **Menus.** File › New Document, New Presentation, Open Document… and the document Print and
  Export entries leave, and so does the workspace's New document, New presentation and Open a
  document or presentation… The menu is rebuilt when Office comes or goes (its entries are
  contributed at the menu's plugin slots).
- **Notes and the inspector.** A note keeps its citations but has no Citations pane, card or
  status item. The inspector over a document tab shows its placeholder. Documents' Share
  providers leave.

On again, all of it returns and each tab reopens its document.

Tests:

- `crates/key-kernel/tests/office_package.rs` (the kernel);
- `tests/host.rs` (documents stay in the Documents folder and the library while off);
- `tests/main-disable.test.ts` (the main half's start, stop, seam and handlers);
- `tests/disable.test.tsx` (renderer: surfaces and seams, the placeholder, opening in the default
  app, a note's citations, the port);
- the document tab in `contributions/plugin-off-view.test.tsx`;
- the default-app fallback in `actions-shell-tail.test.tsx`.

## 31. org.key.databases (core)

A core package, switchable as §20 sets out. Moved: the engine (`crates/key-desktop-host/src/user_database.rs`
with its fan-out and paging tests) into a new runtime crate `plugins/org.key.databases/crates/key-databases`
(`register!`, its own workspace: `engine.rs`, `lib.rs`, `events.rs`), answering the host's
`store_database_*` and `store_item_view` commands (same names) and new ones the host's bridge asks
(`_create_with_schema`, `_apply_as`, `_links`, `_link_targets`, `_find_rows`, `_journal_stepped`,
`_watch`, `_sweep`). Its 21 typed actions are the manifest's, schemas, titles and results unchanged,
removed from key-actions with their tests (now `tests/actions.rs`); new `database.sweep` (the daily
`sweep` job, `scheduling.jobs`, idle) and `database.autoAdd.run` (the `autoAdd` job). The command
classes the host's `priority.rs` had for them are the manifest's `scheduling.commands`, and which
of them leave the host's change generation as it is (`keepsGeneration`) too: the host's
`events.rs` names no database command any more. A help topic (Databases, `ui/help.ts`). The renderer half
(`ui/`, 50 files with `link-picker/` and five stylesheets) and its tests (`tests/`, 56 files);
`renderer/plugins/databases.tsx` is `ui/index.tsx`. A `main/plugin.ts` starts each host's instance
(host prelude `store_database_watch`, as citations does).

- **What stays shared.** key-store keeps the tables, migrations and `key_store::databases`: links,
  backlinks, find, item views and the review read them. key-library stays the library's: the crate
  reaches the library's records through a new host seam `library.records` (`get`, `save`, `byId`,
  `fullById`, `titles`, `deleteTable`), behind the crate's `Records` trait (key-library is a
  dev-dependency for its tests only).
- **The kit.** The table, property and formula pieces the library draws with too (`DatabaseView`,
  `FormulaBuilder`, `PropertyEditor`, `PropertyManager`, `PropertySheets`, `database-client`,
  `database-range-model`, `database-row-projection`, `database-view-model`, `formula-display`,
  `formula`, `property-columns`, `property-draft`) stay in the renderer, owned by `org.key.shell`, so
  the library's lists, a source's properties and formula columns work while Databases is off.
  `library.property.*` and the eight generic `database.formula.*` actions (catalog, status,
  evaluate, analyze, preview, format, prompt, parseAnswer) are `org.key.library`'s. The database
  specimen stays in the app, owned by the package (`owns.paths`). `main/database-row-reveal.ts`
  is the kernel's (2026-12-03): opening a content tab turns a link's `row:` anchor into the tab
  spec's `rowReveal`, which the database page only reads; with Databases off the tab opens to its
  placeholder and the anchor goes unused.
- **Auto-add follows changes through the scheduler.** Nothing polls. The instance's waiter sleeps
  in `library.events` `wait` until the change generation moves, then asks the kernel's scheduler
  to run the `autoAdd` job (`scheduler.jobs` `runNow`, as metadata does); changes while a run is
  asked for merge into it, and the run (`store_database_auto_add`, idle) takes the next change
  again. The job's day-long period is only a fallback. Auto-add's own rows announce themselves
  (`database-changed`) and keep the generation, so a run never asks for another. With no kernel
  attached (tests) the waiter runs the rules itself, at idle. Turned off, `release` wakes the
  waiter and it ends. The orphan sweep stays: at the instance's start, and the daily `sweep` job.
- **Seams it uses.** `library.records` and `library.events` (`generation`, `databaseChanged`,
  `wait`, `release`, new methods; `changed`), `scheduler.jobs` (`residency`, new; `runNow`). `scheduler.residency.set` stays the
  kernel's action; its command is the package's.
- **Seams it provides.** Host: `library.databases` (`create`, `apply`) now goes through the
  package (the review makes and writes its databases with it). The host's bridge
  (`crates/key-desktop-host/src/databases.rs`) asks the package for rows in search everywhere (the
  search package's `library.search` seam), the link picker and an item's links, and drops the
  package's snapshots after the library's undo or redo; each asks only while Databases is on.
  Renderer: `org.key.databases.page` (`ui/api.ts`: a database's page, embedded by the review).
  The properties and formula seams are the library's now: `org.key.library.properties` (was
  `org.key.databases.properties`, notes' page) and `org.key.library.formula` (was
  `org.key.databases.formula`, fill's review and cells).
- **The review needs it.** `org.key.review` declares `dependencies: {"org.key.databases": "^0.1"}`:
  turning Databases off turns the review off first (Settings says so), turning the review on turns
  Databases on. Review keeps its records, forms and risk-of-bias tables in databases, so a review
  without them would be a shell.
- **Turned off.** Its actions and commands are refused ("Databases is turned off in Settings ›
  Plugins"); auto-add and the sweep stop. A page or database tab and All items keep their place and
  show "Databases is turned off" with **Turn on Databases**; the activity bar's Databases, the
  palette's New database and the Workspace sidebar's New page and New database leave; pages stay
  listed in the sidebar (they open to the placeholder). Search everywhere, the link picker and an
  item's links answer without rows (links fall back to the store's plain ends). A source's page,
  the library's lists, properties and formula columns are unchanged. Every table stays on disk,
  dormant; on again, all of it returns as it was. Tests: `crates/key-databases/tests/lifecycle.rs`
  (3: kernel, host, auto-add asked for on changes and merged), `tests/actions.rs` (5), the crate's 51 unit tests, `tests/host.rs` (1, over the
  real host: commands, find, link targets and links on, off and on again), `tests/disable.test.tsx`
  (5), `tests/sidebar.test.tsx` (New page and New database leave the create menu while off),
  `contributions/lifecycle.test.tsx` (the kernel and the shell are what cannot be switched off;
  every core plugin is a package now, and a test checks that none lacks a switch). Pixels: `scripts/database-ux-specimen.cjs --only off` (the off tab).

## 32. org.key.library (app)

The last area move. The library is the app layer that other packages build on, and it stays
**switchable**, as every app plugin is ([U] in plugins.md: kernel and shell are always on,
everything above can be switched off; the kernel's `always_on` and the renderer's `isSwitchable`
already say so for the app layer). Turned off, Key keeps its workspaces, files, notes, PDFs,
documents, databases and search; what goes is the library's own way of working with sources.
Nothing about its data changes: the content store is the kernel's (below), so sources, collections
and tags stay on disk, untouched, and come back as they were. Making it always on would have needed
a third always-on rule for one app plugin; nothing in the other packages needs it to be on to
start, since each asks for the library's seams and draws nothing of them while they are absent.

Moved:

- **The renderer half.** 64 library files from `apps/key/src/renderer/` to `ui/` (lists, the
  library page, a source's page, item detail, entities, the relation map, the Inbox, tags and the
  tag manager, duplicates, import and the Add sheet, file names, Markdown export, highlights) with
  13 stylesheets; `renderer/plugins/library.tsx` is `ui/index.tsx`. 18 renderer tests and 2 main
  tests moved to `tests/`.
- **What the shell drew itself.** The library's item and context-menu entries (Rename file…,
  Delete…, an entity's Search and Overview, from `item-menu.ts`) are `ui/item-menu.ts`; its four
  inspector sections (a source's facts, its notes and highlights, Links to, Linked from, from
  `Inspector.tsx`) are `ui/inspector-sections.tsx`; Workspace Settings' "Adding sources" and
  "Organise" groups on General, "Possible duplicate people" on Indexing, and the Markdown export
  and Files pages are `ui/settings.tsx` (`contributeSettingsSection`, `contributeSettingsPage`).
  The shell draws them where they always were; General itself is the shell's page now
  (`settings-catalog.ts`), and its sections get the window's `workspaceSettings` so a failed write
  still shows in the window's alert.
- **Main.** `main/download-pdf.ts`, `main/add-from-source.ts` and `main/workspace-drop.ts` are the
  package's, started by a new `main/plugin.ts` that provides `org.key.library.main` (`downloadPdf`,
  `addFilesToWorkspace`, `duplicateFiles`, `renameFile`; `main/api.ts`) and answers a native
  view's "Add to library" over what the app lends it (`org.key.shell.library`: the window to ask
  in). Turned off, the IPC handlers go and `main/shell-main.ts`'s uses say the library is off. Finder's
  clipboard files and the open-file queue (`OpenFileQueue`, `clipboardFilePaths`,
  `filePathsPlist`) are not the library's: they are the kernel's `main/finder-files.ts`.
- **Rust.** A runtime crate `plugins/org.key.library/crates/key-library-app` (`register!`, its own
  workspace) answers 23 host commands with the same names: `store_sources`, `_summary`, `_facets`,
  `_selection_overview`, `_source`, `_match_identifiers`, `_create`, `_update`, `_trash`,
  `_delete`, `_bulk_tag`, `_tag_index`, `_tag_apply`, `_tag_apply_many`, `_tag_restore`,
  `_retag`, `_collections`, `_collection_create/_update/_reorder/_delete`, `_membership`,
  `_highlight_uses` (from `library_store.rs`). What followed an edit in the host goes through its
  seams: indexing and lookups start (`library.import` `imported`), duplicates are recounted after
  an edit by hand (`library.files` `wake`). Their classes and facts (`interactive`,
  `changesSources`, `keepsGeneration`) are the manifest's `scheduling.commands`; the host's
  `priority.rs` and `events.rs` no longer name them.
- **Actions (first pass).** 13 typed actions are the manifest's, schemas, titles and results unchanged:
  `library.source.get`, `.summary.get`, `.source.selection`, `.source.trash`, `.source.delete`,
  `.source.tag`, `library.collection.list/create/update/reorder/delete/setMembership`,
  `link.highlightUses`, removed from key-actions (`library.rs`'s and `links.rs`'s definitions,
  `mutations.rs`) with their tests (now `tests/actions.rs`). The typed adapters only stripped
  `workspaceId` and dropped a `null` flag; the manifest passes `null` through, which the commands
  read as missing, as before (tested).
- **The rest of the library (second pass).** No `library.*` action is left deferred. Each area was
  decided on who uses it; 83 more actions and about 75 commands are the package's, with their
  scheduling facts in `scheduling.commands`. All were pure pass-throughs (arguments are the
  parameters less `workspaceId`; checked for every one), so the manifest's schemas, titles and
  results are key-actions' unchanged, and their property order is the WIT's, so the WASM host's
  generated interface did not change.
  - *The Inbox* (`library.inbox.*`, `inbox_*` and the old `feeds_items/_set/_added/_mark_read/
    _counts` names, `src/inbox.rs`, from the host's `inbox_commands.rs`): saving a work to read
    later and adding it to the library is the library's way of working with sources; feeds only
    fill it (org.key.feeds' own commands stay feeds').
  - *Entities and relations* (`library.person/venue/topic/tag.get`, merges of people,
    `library.relation.*`, `store_source_graph`, `src/entities.rs`, from `entity_commands.rs`) and
    *tag analysis* (`library.tag.suggest/previewConversion/plan`): pages over the library's own
    sources.
  - *Hygiene* (`library.source.update` = `store_edit`, `library.duplicate.*`, `library.merge.*`,
    `library.version.*`, `src/hygiene.rs`, from the host's `hygiene.rs`): the duplicate counter is
    the package instance's now; it waits for the indexer (`library.indexer` `idle`), stops with the
    package, and is woken by an edit by hand, by undo (the host asks `store_duplicates_recount`)
    and by the files seam.
  - *Formulas* (`database.formula.*`, `store_formula_*`): already the library's by the lead's
    decision (§31); databases and AI ask them. While the library is off, AI's formula prompt and
    answer reading and the database formula builder are refused: a database's formula column
    keeps its stored values and shows them; it cannot be edited until the library is on.
  - *Properties* (`library.property.list/save/rename/delete/options/option.rename`,
    `.setValue`, `library.source.details`, `src/properties.rs`, `src/entries.rs`): the source's
    own fields. By content hash, a store source answers first and the older PDF library's records
    second (key-library, opened over the same folder), as the host did.
  - *Export, file names and the mirror* (`library.export.markdown.*`, `library.fileNames.*`,
    `library.fileMirror.*`, `src/export.rs` and `src/file_export/`, moved from the host with
    their 25 unit tests): the library's writing of its sources to disk, with the export watcher
    in the instance. What it needs from citations goes through a new host seam,
    `citations.text` (`referenceMarkdown`, `linkItems`, `readCsl`), null while Citations is off.
  - *The source move* (`library.source.ingest/origins/conflicts/conflictCounts/
    resolveConflicts`, `src/source_move.rs`): "add to library or Inbox" from anywhere. Reading a
    web search result as a candidate stays web search's (`library.add` `candidate`).
  - *Entries* (`library.entries.*`: a link, quote or page of notes kept as a source).
  - *Names onto commands it already had*: `library.source.list/facets/create`,
    `library.tag.list/apply`, and `library.source.search` onto search's `store_search`.

  What is not the library's and why:
  - *The kernel's* (`owns` moved to `org.key.kernel`; the commands stay in the host):
    `link.get`, `link.targets` (the shared link graph notes and databases draw), `annotation.*`
    (the reader's highlights, for the PDF and web readers and reviews), `library.status.get` (the
    status bar's indexing, models and power), `library.record.*` and `library.project.*`
    (workspace records and projects: pages, databases, main's windows and the `library.records`
    bridge), `library.projectFolders.*` (the legacy pipeline;
    `workspace_scan_linked_folder` went back to the host's tables, background and slow),
    `library.document.*` and `library.documents.*` (pipeline and linked documents that Office,
    Files, search and main reach whatever is on), `library.import.*`,
    `library.source.attachFile` and `.addFullText` (workspace file storage the web clipper, the
    browser bridge and find-PDF use), and `store_ui_get/_set`, `store_suggest`,
    `store_parse_query`, `store_filter_fields` (the store's query language, which search and
    databases use), `store_page_chunk` (the reader's), `store_journal` (`history.rs`).
    `library.workspace.*` and `history.*` were already the kernel's.
  - *Other packages'*: `library.source.importUrl` is org.key.web's (the clipper's code path, with
    `library.web.*`), `library.scholarly.lookup` org.key.metadata's and `fill.property.*` fill's,
    as their definitions already said.

  Found on the way and fixed: `key_plugin::check` learned `prefixItems`, `minItems` and
  `maxItems` (a tag-to-property pair was not checked as a pair) besides `$ref`, so no
  rejection key-actions' typed inputs made was lost; main's bridge schedules every package's
  typed action by its command (`priority::action_routes`, was key-actions' routes only); the
  `feeds_` slow family became feeds' slow commands by name, so the library's old Inbox names keep
  their own facts; the ownership check picks the most specific pattern, as the kernel does
  (`library.source.*` is the library's, `library.source.attachFile` the kernel's); and the API
  reference generator imports Office's actions from its package again.
- **Keybindings and help.** Library ⌘⌥L and Highlights ⌘⇧H are the manifest's
  `contributes.keybindings` (were `commands/catalog.ts`'s); a Library help topic (`ui/help.ts`).
- **Seams it provides (renderer, `ui/api.ts`).** New: `org.key.library.entities` (entity links and
  popovers and the relation map, for item previews, links and note embeds), `org.key.library.look`
  (Quick Look's detail pane and what it previews), `org.key.library.surfaces` (the list, a
  source's page, the Add sheet, for the action specimens). Unchanged: `.page`, `.works`,
  `.filters`, `.items`, `.annotations`, `.inbox`, `.properties`, `.formula`, `.sourceMove`,
  `.files`.

What stays:

- **The content store is the kernel's.** `crates/key-library` (documents, passages, artifacts,
  workspace records, projects, linked folders, the scholarly cache) is owned by `org.key.kernel`
  now: search's crates, the host's PDF pipeline and databases read it. key-store keeps every
  table, as in the other moves. The host keeps the commands others build on or that are not the
  library's way of working: `store_status`, imports and attaching files, full texts, `store_links`
  and `store_link_targets` (databases' bridge), `store_ui_get/_set` (the sidebar's), `store_suggest`
  (search's booking), `store_page_chunk` (the reader's), notes', undo and redo, and the host
  bridges `library.records`, `.files`, `.import`, `.add`, `.events`, `.indexer`, `library.search`.
  Which of the other `library.*` actions are the kernel's, and why, is listed above.
- **Shell helpers.** `annotation-text.tsx/.css` (a highlight's text, drawn by the inspector, item
  previews and notes) and `thumbnails.ts` (Quick Look's OS thumbnails) moved back to the shell;
  `note-sources.ts` and `heading-anchors.ts` are the shell's (were notes'), so the shell's
  item actions and a source's page do not reach into notes.

**Turned off.** Its actions and commands are refused ("Library is turned off in Settings ›
Plugins"), the Inbox, entities, hygiene and formulas, properties, export and the source move
among them; the duplicate counter and the export watcher stop with the instance. The kernel's
links, highlights, records, documents and file storage keep working. The library, a source's,
highlights, Inbox and entity tabs keep their place and show
"Library is turned off" with **Turn on Library**; its sidebar parts, menu entries, inspector
sections, Workspace Settings groups and pages, Quick Look's detail pane and entity popovers leave;
the main half stops. Other packages draw nothing of its seams. Tests:
`crates/key-library-app/tests/lifecycle.rs` (2: kernel, host; with the moved areas' actions and
commands and the kernel's that stay on), `tests/actions.rs` (4) and 14 more action test files
moved from key-actions (`tests/library_*.rs`, on `tests/common`), `tests/disable.test.tsx` (4), `contributions/lifecycle.test.tsx` (unchanged: the kernel and the
shell are what cannot be switched off; the library is app-layer, so switchable).
