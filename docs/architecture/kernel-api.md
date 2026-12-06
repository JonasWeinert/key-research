# Kernel API (K1)

The kernel authority from [plugins.md](plugins.md) §2, as built. Rust owns every decision; main
stamps callers and executes only what the kernel approves. Stable for K2–K10: add, don't change.

| Part | Where |
|---|---|
| Library | `crates/key-kernel` (`Kernel`, `Registry`, `Register`, `Seams`, `Audit`, `SecretStore`, `os`) |
| Process | `key-kernel-host --data-dir <userData>/kernel --plugins <plugins/first-party> [--secrets-dir <dir> --secrets-backend local\|keychain]`, supervised by main |
| Main client | `main/kernel/client.ts` (`KernelClient`: one typed method per command), `main/kernel/gate.ts` (`KernelGate`: decide → execute → complete), `main/kernel/supervisor.ts` (restart, fail closed, notice) |
| Shared types | `shared/kernel.ts` (`Caller`, `Verdict`, `KernelDecision`, `PluginInfo`, `AuditEntry`) |

## Callers

Main stamps the caller; nothing a renderer, client or plugin sends names one.

| `Caller` (JSON) | Text form | Stamped from | Grant |
|---|---|---|---|
| `{kind: "ui", windowId}` | `ui:window:<id>` | the IPC sender's window | the person: everything, never asked |
| `{kind: "main"}` | `main` | main's own code (menus, deep links, residency) | the person |
| `{kind: "api", clientId}` | `api:client:<id>` | the bearer token, which main hands to `clients.authenticate` | the client's record in `kernel.permissions` (main attaches none) |
| `{kind: "cli", clientId}` | `cli:<id>` | a token `key login` paired (`clients.issue` with `kind: "cli"`) | as `api` |
| `{kind: "agent", sessionId}` | `agent:session:<id>` | the session's private token | defined by the kernel at `callers.openAgent`, with the working folder it canonicalised |
| `{kind: "plugin", pluginId}` | `plugin:<id>` | the plugin's worker port, WASM host or webview bridge | its manifest's permissions (`Grant::from_manifest`) |

External callers belong to app plugins: `api` to `org.key.api`, `cli` to `org.key.cli` (which
requires it), `agent` to `org.key.agent`. While that plugin is off their calls, discovery and
workspace checks are refused with `plugin_disabled`, no CLI client can pair, no agent session
opens, and turning `org.key.agent` off ends its open sessions.

## `kernel.permissions` (K9)

`<data-dir>/permissions.json` (mode 0600, written before memory changes): API and CLI clients
(`id`, `name`, `createdAt`, `kind`, `grant` and the SHA-256 digest of a `key_` + 43-character
token that is shown once and never stored) and plugin grants. An unreadable file is moved
aside (`.unreadable`) and every token is refused until clients pair again. Main's old store
(`<userData>/api/clients.json`) is imported once by `clients.import` and deleted. The kernel
validates every grant (workspace ids, action patterns, absolute and canonical file folders,
read-only without pre-approval). A grant main attaches is honoured only for a client id the
kernel never issued or revoked (in-process test doubles); a stored client always runs under
its stored grant.

Plugin grants (Q13) narrow a plugin's manifest grant: `workspaceIds` (null is all) and
`actionNames` (patterns; null is everything the manifest asks). No record is the manifest's
grant in every workspace. Asking for them on install is K7's.

## Commands (`key-kernel-host`, framed stdio like the other hosts)

| Command | Args → result |
|---|---|
| `kernel.status` | → `{protocolVersion, plugins, issues, auditSeq}` |
| `actions.decide` | `{caller, grant?, action, params, workspaceId?, spec?, facts?, confirmed?}` → `{id, action, params, owner, route, known, mutates, verdict, by?, reason?, status?, code?, message?}` |
| `actions.complete` | `{decision, outcome: "ok"\|"error"\|"declined", code?}` |
| `actions.visible` | `{caller, grant?, actions: [{name, mutates, destructive}]}` → `{actions: [{name, mutates}]}` |
| `actions.sync` | `{actions: [{name, mutates, destructive, target}]}`: facts of TS-owned actions (UI, Office) |
| `actions.owner` | `{name}` → `{action, owner, route, interceptors}` |
| `scope.windows` | `{caller, grant?, windows: [{windowId, workspaceId, viewWorkspaceIds}]}` → `{windowIds}` |
| `scope.workspace` | `{caller, grant?, workspaceId}` → a verdict |
| `callers.openAgent` / `callers.close` | `{sessionId, workspaceId, folder?, name?, openedAt?}` → `{grant}` / `{caller}`; refused while `org.key.agent` is off |
| `callers.list` | → `{agents: [{sessionId, name, workspaceId, folder, openedAt}]}` (Settings › Local API › Agent sessions) |
| `clients.list` / `clients.get` | → `{clients}` / `{id}` → `{client}`; never digests |
| `clients.issue` | `{name, grant, kind?: "api"\|"cli"}` → `{client, token}`; the token only here |
| `clients.authenticate` | `{token}` → `{client, caller}` (both null when unknown): the caller main stamps |
| `clients.update` / `clients.revoke` | `{id, grant}` → `{client}` / `{id}` → `{revoked}`; revoking emits `client.revoked` |
| `clients.import` | `{clients: [{id, name, createdAt, grant, digest}]}` → `{imported}` (migration) |
| `clients.activity` / `callers.activity` | `{id, limit?}` / `{caller, limit?}` → `{activity: [{seq, at, caller, action, workspaceId?, via?, outcome, code?}]}`: decisions joined with their results, newest first |
| `grants.plugins`, `grants.plugin.get`, `grants.plugin.set` | `{plugin, workspaceIds?, actionNames?}`: per-workspace and per-action plugin grants |
| `plugins.list` | → `{plugins: [{id, name, version, layer, state, alwaysOn, requires, requiredBy, effects, blocked?}], issues}`; `blocked` says why Key will not load it (an installed package that changed on disk since it was installed) |
| `plugins.verifyInstalled` | `{id}` → `{ok}` or `{ok: false, reason}`: an installed package checked against the SHA-256 recorded at install (`install::package_digest`); a changed one is turned off and marked `blocked`. Main asks before it loads an installed package's code |
| `plugins.enable` / `plugins.disable` | `{id}` → `{enabled}` / `{disabled}`: every plugin switched, dependencies first / dependents first |
| `plugins.activate` / `plugins.idle` | `{id}`: an instance started / unloaded after idling (K3) |
| `plugins.register` | `{plugin, effect}`: a run-time registration, undone with the plugin (`seam`, `consumer`, `actions`, `hook`, `external`) |
| `plugins.effects` | `{id}` → `{effects}` |
| `seams.list` / `seams.choose` | → `{seams: [{seam, sealed, cardinality, providers, consumers, chosen?}]}` / `{seam, plugin}`: the choice is kept in `plugins.json` (`providers`) while its provider is off or uninstalled. A call to an open seam's action (`SEAM_ACTIONS`) runs as the chosen provider's own action from its manifest's `provides[].actions` (the decision's `action` and `owner`, with `seamAction` the name called); when that provider is off, uninstalled or does not map the action, the default owner answers and the decision's `notice` says why |
| `scheduler.activity.list` (alias `kernel.activity.list`) | → the app-wide ledger's activity (`crates/key-scheduler`) plus `jobsDue`; also ticks idle unload |
| `themes.list`, `themes.active`, `themes.choose` | the themes of plugins that are on (compiled by `key_plugin_api::theme`) with their `modes` (`{id, name, description, flags, preview}`), Key's own `key: {modes, accents}`, the person's choice (`active`, `mode`, `accent`, `badges`, `density`) and refused theme manifests; `active` → `{id, mode, accent, flags: {filledBadges, solidCapsules, filledSelection, heavyTitles}, css, colors, slots, fonts: [{family, file, weight, italic}], systemFonts, density, problem}`: `css` is the theme's blocks plus the mode's tokens and the density's heights (and Key's accent; for Key's default mode at regular density it is empty), with font files resolved inside `<plugins>/<id>/`; a chosen mode the theme no longer has falls back to its default; `choose {theme?: id\|null, mode?: id\|null, accent?: id\|null, badges?: tinted\|filled\|null, density?: compact\|regular\|comfortable}` refuses an unknown theme, unresolvable fonts, a mode the theme does not have and an accent Key does not offer; choosing another theme without a mode goes to its default mode (K10). Layout (Settings › Layout): `list` adds `layouts: [{id, name, description, plugin?, layout}]` (Key's presets, then those of theme plugins that are on, `<pluginId>/<id>`) and `layout`; `active` adds `layout: {preset, name, automatic, suggested, modified, overrides, layout, activity: {order, hidden}, problem}`: the chosen preset (or, while Automatic, the active mode's suggestion, else `classic`) with the person's changed options over it; a preset whose plugin is off falls back and says why. `choose {layout: {preset?: id\|null, set?: {option: value}, reset?: true, activity?: {order, hidden}}}` refuses an unknown preset, an unknown option or a value outside its set; `preset` clears the changed options, `set` keeps only the options that differ from the preset, `reset` drops them |
| `audit.read` | `{after?, limit?}` → `{entries, last}` |
| `secrets.status`, `secrets.list`, `secrets.set`, `secrets.delete`, `secrets.clear`, `secrets.unlock`, `secrets.import`, `secrets.values` | `kernel.secrets`; only main sends these; `values` is for host preludes |
| `os.file.open`, `os.file.reveal`, `os.file.openWith`, `os.file.apps` | `{path, app?, caller?}`: performed through `NSWorkspace` after the decision |
| `os.prepare` | `{decision, request}` → `{ticket, instruction}`: an approved `os.dialog.open/save`, `os.share.show`, `os.drag.start`, `os.notification.post/withdraw` decision becomes the exact instruction main's presenter draws (`crates/key-kernel/src/native.rs`, `main/native-services.ts`); each decision opens one ticket |
| `os.finish` | `{ticket, result}` → the caller's result (`{paths}`, `{path}`, `{shared, filePaths}`, `{clicked}`), validated and audited without paths |
| `os.share.copyPath` | `{decision, name, extension}` → `{path}`: where main writes a copy made only to share; the kernel removes it 10 minutes after the sheet (an hour if it never showed), at quit, and sweeps leftovers at start |
| `os.mail.compose`, `os.services.invoke` | `{decision, request}`: performed by the kernel (`NSSharingService` in a one-shot `--os-helper mail` run loop; `NSPerformService` on a private pasteboard) |
| `os.services.reply`, `os.services.provided` | `{request, text?, error?}`: main's answer to the event `os.services.requested {request, pluginId, action, text, returnsText}` (a plugin's Services menu entry was chosen; `services.rs`) / → `{services, serving}`: the entries of plugins that are on, and whether the helper runs. `key-kernel-host --services-plist json --plugins <dir> [--first-party-package <dir>]…` prints the NSServices for packaging |
| `secrets.plugin.has`, `secrets.plugin.place` | `{pluginId, name}` → `{has}` / `{pluginId, url, secret: {name, query?, header?}}` → `{verdict: "allow", insert: {header?: [name, value], query?: [name, value]}}` or a refusal: a plugin's own secrets for its runtime (granted `secrets`, on, declared host) |
| `secrets.plugin.list`, `secrets.plugin.set`, `secrets.plugin.delete` | `{pluginId, name?, value?}`: names and hints, setting (empty removes) and removing, for the person in Settings › Plugins; `secrets.list`/`values`/`set` leave plugin namespaces out |
| `os.fake.calls` | what the fake platform recorded (`KEY_KERNEL_OS=fake`, used by tests and test mode) |
| `grants.workspaces.get` / `grants.workspaces.set` | `{id}` / `{plugin, workspaceId?, granted}` → `{all, workspaces}`: a third-party plugin's workspaces (Q13) |
| `scheduler.permit.request` / `.finish`, `scheduler.permits.release` | a host's background slot `{host, ticket, plugin, class?, kind?}` → `{task, granted}`; `{task, usage, ok}`; `{host}` (`crates/key-kernel/src/ledger.rs`) |
| `scheduler.report` | `{reports: [{kind: call\|usage\|residency, …}]}`: hosts' metering, booked to plugins |
| `scheduler.action`, `scheduler.control`, `scheduler.held`, `scheduler.tick` | the `scheduler.*` actions main routes here; the monitor's controls; what hosts hold; a tick while slots wait |
| `events.command` | `{command, args, result, workspaceId}` → `{notices, followSharedFiles}`: a host command's facts, journaled (`facts.rs`) |
| `events.host` | `{workspaceId, name, result}` → `{notices}`: a desktop host's own event |
| `events.publish` | `{events: [{name, workspaceId?, context?, data?}], source?}` → `{events}`: facts main or a plugin (own `<id>.*` only) observed |
| `events.subscribe` / `events.read` / `events.ack` | `{consumer: "main:<name>", filters?, from?}` / `{consumer, limit?, redeliver?}` → `{events, cursor, more}` / `{consumer, cursor}` |
| `events.replay` | `{after, filters?, limit?}` → `{events, cursor, more}`; `replay_unavailable` past the kept window |
| `events.subscriptions`, `events.live` | consumers with filters and cursors / checks a live event's name (never a fact's) |
| `hooks.list` / `hooks.begin` / `hooks.step` | listeners / `{hook, subject?, caller?, workspaceId?, context?, value, decision?}` → `{run?, mode, budgetMs, listeners, sealed?}` / `{run, plugin, result, elapsedMs?}` → `{value, next?, done?}` |

Events (id-0 frames): `plugin.stateChanged {id, state}`, `events.wake {plugin, event, cursor}`, `client.revoked {id}` (main delivers it as a live event on its `EventBus`, which closes that client's streams).

`actions.decide` and `scope.workspace` take `via` (`rest`, `mcp`, `events`, `agent`): how an external call arrived. It is kept in the audit entry and its result; a `scope.workspace` naming `action` audits its refusal as that call's decision, so one trail (`clients.activity`) covers REST, MCP, the CLI and agents, refusals before a decision included. A client's write is the fact `action.changed` with `{caller, via}` as its data.
Events (id-0 frames): `plugin.stateChanged {id, state}`, `events.wake {plugin, event, cursor}`, `scheduler.permit.granted {host, ticket, task}`, `scheduler.held {held, backgroundLimit}`, `theme.changed {theme, mode, accent, badges, density, layout}` (a choice, or the active theme's plugin turned off or on; main sends it on as the live event `theme.changed`, never a fact: the choice is kept in `plugins.json` and audited).

## Sandboxed runtimes (K8)

| Command | Args → result |
|---|---|
| `net.decide` | `{pluginId, url}` → a verdict: HTTPS to a host the `network` permission lists, or HTTP(S) to this computer's loopback (`127.0.0.1`, `localhost`, `[::1]`) on a port the opt-in `localService` permission lists (main then marks that hop's `localPort` for the plugin host). Main asks it for every hop of a JS worker's `key.net.fetch` (redirects included, at most 5) before the WASM host's `net.fetch` `{pluginId, request}` fetches through key-safe-http (`main/plugin-runtime/net.ts`) |
| `plugins.settings.get` / `plugins.settings.set` | `{id}` / `{id, values}` → `{values}`: a plugin's settings, app-wide, validated against its manifest's settings schema (`null` resets a value); a set is audited (`plugin_settings.rs`). Main stamps the plugin from its port, or acts for the person in Settings |
| `plugins.settings.import` | `{settings: {<plugin id>: values}}` → which were imported and which wait: main's one-time import of `userData/plugin-settings.json` (entries for plugins not yet known stay in the file) |
| `browser.decide` | `{pluginId, capability, url, confirmed?}` → declared for the site, then `confirm` until the person allows the site (persisted in `site-grants.json`) |
| `browser.sites` / `browser.revoke` | → `{sites}` / `{pluginId, site?}` |
| `plugins.usage` | `{id, wallMs, memoryBytes, ok}` → `{overrun}`: booked in the ledger, checked against the limits |
| `plugins.limits` / `plugins.limits.set` | `{id}` → `{limits}` / `{id, callMs, memoryMb}` (never below K3's defaults) |

| `packages.pin` / `packages.pins` / `packages.unpin` | `{id, sha256, repin?}` → `{status: pinned\|verified\|repinned, sha256}` or `{status: "changed", pinned, found}`: install-time digest pins of third-party WASM packages (K7, `src/pins.rs`, `<data-dir>/package-pins.json`, audited as `kind: "package"`). The first load pins; a changed package is not loaded until the person pins it again (`repin`, which main sends for `--key-plugin-repin=<id>`); main then starts `key-plugin-host --package <dir> --pin <sha256>`. Key's own packages are pinned in the repository (`digests.json`) and refused here |

`key-kernel-host --first-party-package <dir>` declares Key's own WASM packages (`plugins/packages`) like first-party manifests. The WASM host itself is `crates/key-plugin-host` (`main/plugin-runtime/wasm-host.ts`).

## Events and hooks (K6)

**Facts** (`crates/key-kernel/src/bus.rs`) are journaled in `<data-dir>/events.jsonl` with a
cursor (`seq`, rotated at 8 MB); consumer cursors persist in `event-cursors.json`. A consumer
gets each fact once per process (`read`), acknowledges a cursor (`ack`, idempotent, never
backwards) and after a restart is handed again what it had not acknowledged. Plugins'
manifest `events` filters (`event`, `.*` families, `when`, `batchMs`) are evaluated by the
kernel; a match wakes the plugin (`events.wake`, scheduler `Trigger::Event`). Lifecycle
changes after start-up are facts (`plugin.stateChanged`). **Live events** (window and process
signals) are main's only and never journaled. `facts.rs` holds what was `actions-events.ts`:
which facts and renderer channels a command or a host event makes.

Main's `EventBus` (`main/kernel/bus.ts`) delivers notices in order to windows (renderer
channels), app plugins (`onWorkspaceChange`, `context.events`) and so B2's `/v1/events`
stream; a client write is the fact `action.changed`. Host events wait while the kernel is down.

**Hooks** (`hooks.rs`): waterfall (rewrite, answer, veto) and serial (pass, veto) by priority
then install order; overruns are skipped; fail-closed hooks veto on errors. Out-of-process
listeners (main, workers, WASM) run step by step and act before the operation only (`after`
is refused); first-party Rust in the same process may wrap (`Kernel::listen_local`,
`run_hook`). Sealed seams' actions have no interceptors. `actions.decide` lists
`interceptors`; main runs `action.run` before executing and the kernel decides rewritten
params again (`vetoed` otherwise). Every step and outcome is an audit entry (`kind: "hook"`).

The other kernel-dispatched hooks run at the actions of the package that owns the operation
(`operation_hooks.rs`: `item.create` at `library.source.create`, `export.write` at the
library's, the review's and Office's exports, `ai.request` at AI requests, …). A decision
lists the ones a plugin that is on listens to (`hooks`, with `stage`); main runs `before`
hooks over `{action, params}` after `action.run`, and `search.rank` over
`{action, params, result}` once the search answered, so listeners reorder the results.

The desktop host publishes item-level facts itself (`crates/key-desktop-host/src/item_facts.rs`):
a thread follows the store's change log (`source_input_changes`, consumer `kernel.facts`)
after each commit and sends `item-facts` to main, which the kernel journals as
`item.created` (with `item.kind`), `item.updated` (`fields`), `item.deleted`,
`item.trashed`, `file.attached`, `file.detached`, `note.saved`, `collection.changed`,
`tag.changed` and `reading.event`.

## Decisions

`verdict` is `allow`, `confirm` (`by: "key"` for Key's sheet, `"owner"` for the caller's
owner such as an agent's approval row; call again with `confirmed: true`), or `refuse`
(`status`, `code`, `message`). Codes: `plugin_disabled`, `scope_denied`, `unauthorized`,
`target_unavailable`, `invalid_params`. Main adds `kernel_unavailable` when the kernel is down:
nothing runs then.

A third-party plugin's first call into Key's data in a workspace is `confirm` with `by: "key"`, `reason: "workspace"` (Q13): Key's sheet (`main/kernel/workspace-sheet.ts`, through `KernelGate`) offers Allow, Allow in All Workspaces (`grantScope: "all"`) and Don't Allow; the answer persists in `<data-dir>/workspace-grants.json`. Its own actions and its own plugin data are not asked for; first-party plugins are granted every workspace.

Every action is exposed to API, MCP, CLI and agent clients (2026-12-04); a third-party plugin may
opt one out (`expose: false`), and the kernel then refuses and hides it for those callers.
Nothing is refused for being the person's own: such calls ask.

Order: alias and parameter mapping → the owner is on (every caller) → `shellOnly` only from a
workspace shell among Key's windows → the person is allowed → an opted-out action is refused
for clients → the caller's grant (workspace, action patterns, read-only, `os` service,
`openExternalUrl`, a named plugin's data namespace, the request's workspace, the window's
workspaces, file folders, Office documents) → confirmation by Key's sheet (sealed
`os.dialogs`/`os.dragOut` always, `reason: "sealed"`; `personOnly` actions, `reason: "person"`;
changes through a sealed seam such as `history.*` and `scheduler.*`, `reason: "sealed"`;
destructive unless pre-approved).

Every decision, result, lifecycle change, run-time registration, secret change and OS service
use is an audit entry (`<data-dir>/audit.jsonl`, rotated at 8 MB; parameters never written).

## Lifecycle

Manifests come from `--plugins <plugins/first-party>` and the first-party packages beside it
(`plugins/org.key.*/manifest.json`). States: `declared`, `enabled`, `active`, `idle`, `disabled`. First-party plugins start on unless
turned off; third-party ones start off until turned on (Q10); the choice persists in
`<data-dir>/plugins.json`. Kernel and shell are always on. Disabling a plugin first disables
the plugins that require it (`dependencies` and providers of required `consumes`), then undoes
its effects in reverse order. Ownership is declared from manifests whether a plugin is on or
off, so a disabled plugin's actions are refused by name.

The kernel holds the app-wide `kernel.scheduler` ledger, the only one: workspace hosts are attached to it in their prelude (`scheduler_remote`), ask it for background slots and report their calls, tokens and residencies over their own channel (`main/scheduler-bridge.ts`), and the activity monitor reads only it. a plugin is registered when it is
turned on and unregistered when it is turned off; an approved call activates its owner
(`enabled`/`idle` → `active`, a `plugin.stateChanged` event); a tick unloads idle ones
(`active` → `idle`).

## Routing

`route` is `desktop`, `office`, `main`, `ui` or `plugin` (a plugin's own runtime for
`<pluginId>.*`). The table main's executor reads is `crates/key-kernel/fixtures/routes.json`
(`KEY_KERNEL_BLESS=1 cargo test` rewrites it). A compiled-in plugin package's own actions
(`runtime.kind: "rust"`, its manifest's `contributes.actions`) route to `desktop`, with the
manifest's facts; the workspace host runs them through `key-plugin` ([plugin-packages.md](plugin-packages.md)).
