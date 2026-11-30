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
| `plugins.list` | → `{plugins: [{id, name, version, layer, state, alwaysOn, requires, requiredBy, effects}], issues}` |
| `plugins.enable` / `plugins.disable` | `{id}` → `{enabled}` / `{disabled}`: every plugin switched, dependencies first / dependents first |
| `plugins.activate` / `plugins.idle` | `{id}`: an instance started / unloaded after idling (K3) |
| `plugins.register` | `{plugin, effect}`: a run-time registration, undone with the plugin (`seam`, `consumer`, `actions`, `hook`, `external`) |
| `plugins.effects` | `{id}` → `{effects}` |
| `seams.list` / `seams.choose` | → `{seams: [{seam, sealed, cardinality, providers, consumers}]}` / `{seam, plugin}` |
| `scheduler.activity.list` (alias `kernel.activity.list`) | → the app-wide ledger's activity (`crates/key-scheduler`) plus `jobsDue`; also ticks idle unload |
| `audit.read` | `{after?, limit?}` → `{entries, last}` |
| `secrets.status`, `secrets.list`, `secrets.set`, `secrets.delete`, `secrets.clear`, `secrets.unlock`, `secrets.import`, `secrets.values` | `kernel.secrets`; only main sends these; `values` is for host preludes |
| `os.file.open`, `os.file.reveal`, `os.file.openWith`, `os.file.apps` | `{path, app?, caller?}`: performed through `NSWorkspace` after the decision |

Events (id-0 frames): `plugin.stateChanged {id, state}`, `client.revoked {id}`.

`actions.decide` takes `via` (`rest`, `mcp`, `events`, `agent`): how an external call arrived;
it is kept in the audit entry and its result, so one trail covers REST, MCP, the CLI and agents.

## Decisions

`verdict` is `allow`, `confirm` (`by: "key"` for Key's sheet, `"owner"` for the caller's
owner such as an agent's approval row; call again with `confirmed: true`), or `refuse`
(`status`, `code`, `message`). Codes: `plugin_disabled`, `scope_denied`, `unauthorized`,
`target_unavailable`, `invalid_params`. Main adds `kernel_unavailable` when the kernel is down:
nothing runs then.

Order: alias and parameter mapping → the owner is on (every caller) → the person is allowed →
the caller's grant (workspace, action patterns, read-only, `os` service, `openExternalUrl`,
the request's workspace, the window's workspaces, file folders, Office documents) →
confirmation (sealed `os.dialogs`/`os.dragOut` always; destructive unless pre-approved).

Every decision, result, lifecycle change, run-time registration, secret change and OS service
use is an audit entry (`<data-dir>/audit.jsonl`, rotated at 8 MB; parameters never written).

## Lifecycle

States: `declared`, `enabled`, `active`, `idle`, `disabled`. First-party plugins start on unless
turned off; third-party ones start off until turned on (Q10); the choice persists in
`<data-dir>/plugins.json`. Kernel and shell are always on. Disabling a plugin first disables
the plugins that require it (`dependencies` and providers of required `consumes`), then undoes
its effects in reverse order. Ownership is declared from manifests whether a plugin is on or
off, so a disabled plugin's actions are refused by name.

The kernel holds the app-wide `kernel.scheduler` ledger: a plugin is registered when it is
turned on and unregistered when it is turned off; an approved call activates its owner
(`enabled`/`idle` → `active`, a `plugin.stateChanged` event); a tick unloads idle ones
(`active` → `idle`).

## Routing

`route` is `desktop`, `office`, `main`, `ui` or `plugin` (a plugin's own runtime for
`<pluginId>.*`). The table main's executor reads is `crates/key-kernel/fixtures/routes.json`
(`KEY_KERNEL_BLESS=1 cargo test` rewrites it).
