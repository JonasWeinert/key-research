# C. key-agent: an agent engine from a T3 Code fork

The user's brief: "Fork T3code and watch upstream, strip all of its electron, unnecessary
ui, etc in our fork so we only keep the engine. We use that as our agent engine and user
like in t3 code can just connect their own agent and run from there. The agent integration
should be across the app but expose tools dynamically based on what the agent needs eg
based on what user views. Generally we want an app wide sidebar for it (in places where we
have one, add as tab), in other places add just so. And a typical agent window (like T3's
main layout)." Decision: "lets call it key-agent. and adhere to theo's trademark and so on."

## Licence and trademark (mandatory)

- T3 Code (github.com/pingdotgg/t3code) is MIT. Keep its copyright notice and the licence
  text in the fork and in Key's third-party notices.
- Its TRADEMARK.md protects the names "T3 Code", "T3 Connect" and "T3 Tools", the T3
  wordmark, logos, app icons and **visual trade dress**. The fork must therefore:
  - use the name key-agent;
  - remove every T3 name, logo, icon and brand asset from shipped code and UI;
  - carry only a plain-text factual attribution in its README and in Key's About and
    notices, without logos: "key-agent is an unofficial fork based on the T3 Code source
    code; it is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.";
  - not copy T3's visual design. Key's agent window may use the same kind of layout
    (thread list, conversation, composer, diff and terminal panes), but drawn in Key's own
    design language and components.
- Check that every dependency we keep is permissively licensed and listed in the notices.

## Upstream tracking

An upstream clone is at `target/t3code-upstream` (gitignored), at its current `main`. Set up
the fork the way `vendor/README.md` requires for vendored code:
- a version record (the upstream commit);
- our changes as a patch series, or a fork branch, that can be rebased;
- an update script that fetches upstream, reapplies our patches and reports conflicts.

The lead will create the GitHub fork repository when the user approves. Until then, work
locally: for example `vendor/key-agent` as a plain directory with a recorded base commit and
patches. Say in the Plan which layout you chose and why.

## What to build

1. **Analysis.** Map T3 Code's architecture: `apps/server`, `apps/web`, `apps/desktop` and
   `packages/*` (provider adapters for Codex, Claude Code, ACP, Cursor, OpenCode and others,
   contracts, client-runtime, source-control and secret providers).
   - Decide what the engine is: the provider and session orchestration, event stream,
     tool and approval flow, and the contracts.
   - Decide what goes: Electron, the marketing, mobile and web UI, branding, issue
     trackers, and source-control hosts we do not need.
   - Write this as the Plan.
2. **Stripped engine.** Build the stripped engine as a headless process Key starts and
   supervises, like its other hosts:
   - a typed protocol to Key's main process;
   - the user connects their own agent (Codex, Claude Code, any ACP agent) as in T3 Code;
   - session persistence in Key's data directory;
   - no UI of its own.
3. **Dynamic tools.** Tools are Key's action catalogue (B1), exposed over MCP (B2), filtered
   by the user's current context (the active view, selection and workspace).
   - B2 is being built in parallel. Define the context→tool-set selection as a pure,
     tested function now, against the catalogue's discovery shape.
   - Leave the MCP wiring as an item that waits for B2.
4. **UI.**
   - An app-wide agent sidebar: a tab where a sidebar already exists, its own sidebar
     elsewhere.
   - An agent window with a thread list, conversation, composer, approvals, and diff and
     terminal panes.
   - Both in Key's design language with Key's components. Do the UI after the engine
     works; B1 is consolidating components in parallel, so reuse them rather than adding
     new ones.

## Boundaries

Other streams are working in parallel (B1 in wave/b1-actions, B2 in wave/b2-api, A10 in
wave/a10-*). Keep app edits small and additive; new code goes in new files and directories.
No network access may be needed at test time. Your sandbox cannot bind sockets: test
in-process and mark socket tests for the lead.

## Plan

(Item 0 writes this.)

## Checklist

- [ ] 0 Investigate the upstream clone and Key's host and process patterns, write the Plan
  above (engine boundary, what is removed, fork layout and update path, protocol, the
  trademark checklist, dependencies with licences, test approach, Deviations), and replace
  this item with 12 to 25 concrete items, each naming its test. Then tick this line and go
  straight on.

## Progress
