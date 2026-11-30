# Kernel program: the plugin system for real

The user's goal: the API, CLI, MCP and agent are only reliable once one kernel owns every
action, caller, permission, event and resource. So the kernel comes first, and every
existing feature moves onto it as a plugin, as designed in `docs/architecture/plugins.md`.
That document is binding, including its §13 decisions. Track everything deferred in
`tracker.md`.

## Already done

| Step | What is done |
|---|---|
| M0 | `key-plugin-api` contract |
| M1 | Renames with aliases (B2) |
| M3 | Layer lint with a shrinking baseline (B1) |
| M4 | Contribution points (B1 item 18) |
| M5, part | 24+ first-party manifests and the ownership check (B1 item 19) |
| M11, part | B2 callers with grants, checked in B2's own dispatcher |

## Phase 1: parallel tracks, each on its own branch from main

| Track | Steps | Scope |
|---|---|---|
| K1 kernel authority | M2 + M9 authority | `key-kernel-host` (Rust process, supervised by main). See below. |
| K2 plugin data | M8 | key-store JSON plugin data: per-item fields, per-plugin collections, JSON-path indexes declared in manifests. Versioned records with lazy upgrade. Sync and export with items. The uninstall sheet's three choices. Typed actions; the kernel stamps the plugin id. |
| K3 scheduler and activity | M7 + §2.10 | A plugin-aware ledger over key-store's priority classes: shares rather than caps, foreground first, idle borrowing (user idle, on power, thermal, memory), on-demand activation, idle unload, resident slots, scheduled jobs. Residency is unified. The activity monitor in Settings › Plugins shows CPU, memory, network, tokens, wake-ups and resident time, with pause and raise-limit controls. |
| K4 structural UI | M4 completion | The 11 audit items. A sidebar contribution point. Home, the library list and record pages become contributed views owned by their plugins. Primitives adopted across views. Settings › Plugins (list, layer, owner, permissions, on/off), wired to K1's lifecycle when it lands. |
| K5 JS UI runtime | M10 | The sandboxed hidden-renderer worker pool: one per trust tier, isolated contexts, at most 8 per renderer, moved to a renderer of its own after crashes. The escape-test suite gates pooling. The `@key/plugin-ui` reconciler emits Key kit trees, rendered by the shell. The bridge to the kernel API goes over a port only. Sandboxed webviews last. |

K1 is the critical path. It builds `crates/key-kernel` (library) and `key-kernel-host` (process):
- **Lifecycle:** loads the first-party manifests; plugins start, stop and disable; registrations undo themselves on unload.
- **Action register as the single authority:**
  - It routes by owner and target, with reversible registration.
  - Every call carries a caller: the UI window, an API client, an agent session, the CLI, a plugin. Main stamps the caller, and only the kernel decides.
  - Grants, permissions, the destructive and confirmation policy, and the sealed seams (Q6, Q15) are enforced here.
  - The audit log of who called what lives here.
  - Main's `actions.ts` and B2's dispatcher become thin clients of the kernel.
- **Seam registry:** providers and consumers; sealed seams are rejected.
- **Native OS services (Q12):** sharing, mail, notifications, dialogs, open-with/reveal, drag-out and system services become kernel services in Rust (objc2). Main keeps only a thin window-bound presenter.
- **Secrets:** the Keychain moves into `kernel.secrets`.
- **Tests:** caller-identity and grant contract tests for every path (UI, REST, MCP, CLI, agent), replaying B2's scope and contract tests unchanged.

K1 status (wave/k1-kernel): built as described in `docs/architecture/kernel-api.md`; what is left is listed under "K1 kernel authority" in `tracker.md`.

## Phase 2: after K1 lands

| Track | Steps | Scope |
|---|---|---|
| K6 events | M6 | A durable event bus from the journal, with declared filters. Waterfall and serial hooks run by the kernel. `actions-events.ts` and host events move onto it. B2's ordering contract is kept. |
| K7 plugin manager | M5 rest | Enable and disable app plugins (feeds, canvas, review, reading list, agent, API, CLI). Disabling tests run per app plugin. The layer lint is tightened. |
| K8 plugin host | M9 rest + §5 | `key-plugin-host` (WASM, reusing `key-extension-wasm` and `-package`). One site extractor moves from `web_meta` to WASM. The add-on gets declarative contributions and the fixed set of page capabilities. |
| K9 re-home | M11 | B2, B3 and key-agent become proper app plugins on the kernel's callers and grants. Their dispatchers keep no checks of their own. |
| K10 themes | §4.2 | Theme contributions: tokens, slots and fonts. Done on `wave/k10-themes` (tracker § K10). |

## Phase 2b: rebuild the app as kernel, shell and plugins (the whole implementation)

The goal is not manifests over one app. The running app becomes the kernel, the shell, and
plugin packages loaded by the kernel.

The convention is [plugin-packages.md](../architecture/plugin-packages.md); `org.key.feeds`
moved first (wave/p-feeds, recorded in `tracker.md`).

**Package layout.** Every area in §1 "Every current area, mapped" moves into its own package
under `plugins/<id>/`:
- its manifest;
- its Rust crate or crates (engine logic, registering actions, seams, jobs and data
  through the kernel at start);
- its UI module (contributions only: views, panels, menus, settings and so on, registered
  through the shell's points);
- its tests.

**Loading.** The main app's `index.ts`, `WorkspaceContent`, `App` and the host dispatch tables stop
importing areas directly; the kernel loads plugin packages and the shell renders what they
contribute. The import graph enforces it: the layer lint goes to errors and the baseline
reaches 0.

**Order.** Run as parallel per-area tracks once K1 (kernel) and K4 (shell contribution points
and views) have landed:
1. **App plugins first** (they can be switched off): feeds/RSS, reading list, canvas, review,
   fill, literature search, institutional access, EndNote/.bib sync, Zotero, API/MCP, CLI,
   agent, browser bridge.
2. **Then the core plugins:** databases, notes, search/index, metadata/web, citations,
   documents (Office), PDF, media, files and terminal.

**Each area's move must keep its behaviour.** Required:
- its tests pass;
- B1's pixel gate passes for its UI;
- `check:ownership` passes;
- disabling tests pass for every app plugin.

Then the kernel and shell are checked to import no plugin (lint at 0), and Settings ›
Plugins lists, turns off and on, and monitors every plugin.

## Phase 3

| Step | Scope |
|---|---|
| M12 | Developer mode, sideloading, the first third-party plugin examples on `keyApi ^0.x`, with retired GPUI-era crates (Q3) |

## Rules for every kernel track

- Behaviour stays the same unless the doc says otherwise. Keep B1's zero-pixel gate for UI not deliberately changed, and the ui-standards for UI that is.
- Core logic stays in Rust.
- Every new action is typed, has an owner, and passes `check:ownership` and `check:layers` (the baseline only shrinks).
- Merge main often. Main moves as tracks land.
- Add whatever you defer to `tracker.md` in your branch. The lead reconciles it.
