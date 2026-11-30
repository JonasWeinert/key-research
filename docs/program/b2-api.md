# B2. Local API and MCP server over the action catalogue

The user's brief: "We want to get this app ready for external interactions, eg by agents
using mcp but also through a cli. … Every action must be exposed as a function that the
engine, the ui bridge, etc use. We then expose them all as api as well (and mcp as well) -
later we will make the mcp a subset but for now everything. This also applies to UI actions
like navigating a tab, text highlights, etc - so an agent can also open something for me."
After B2, B3 builds a CLI on the same API. The lead tests the CLI end to end.

B1, the catalogue, is still being finished in another worktree (wave/b1-actions, migration
items 12–19). This branch was cut from it. Read docs/program/b1-actions.md (the catalogue
design and its "B2/B3 contracts" notes) and the catalogue code before planning.

## What to build

- **One local API process surface in Key's main process:**
  - HTTP on 127.0.0.1 only, on a configurable port.
  - Bearer tokens that Key issues and revokes from Settings, scoped per client, with an
    optional read-only scope and per-workspace limits. Reuse the browser bridge's
    authentication and pairing patterns where they fit.
  - `GET /v1/actions` returns the catalogue with JSON Schemas.
  - `POST /v1/actions/<id>` invokes an action, with the same validation, ownership and
    window routing the UI uses (no second code path).
  - `GET /v1/events` streams events (SSE) for changes and action results.
  - UI actions (open a tab, reveal a highlight, select) are routed to the right window,
    exactly as B1's UI routing does.
- **An MCP server exposing every catalogue action as a tool:**
  - Tool names, descriptions and input schemas are generated from the catalogue, so adding
    an action adds a tool. Use annotations (readOnlyHint, destructiveHint) from the
    catalogue's read/write facts.
  - Two transports:
    - **stdio**, through a small `key-mcp` launcher that connects to the running app with a
      token;
    - **streamable HTTP**, on the same local server.
  - Write actions that are destructive ask for confirmation in Key's UI unless the client
    has a pre-approved scope.
  - Use the official MCP TypeScript SDK (MIT) or a Rust SDK, after checking licences.
- **Generated reference docs** for the API and MCP tools, produced from the catalogue.
- **Contract tests:**
  - every catalogue action is reachable through both HTTP and MCP with identical
    validation errors;
  - token scopes are enforced;
  - unknown and closed inputs are refused;
  - UI-action routing works;
  - event ordering is correct.

## Boundaries

B1 is still changing renderer controls and adding catalogue entries. Do not edit B1's
migration targets. Consume the catalogue through its exported discovery and invocation
functions. If something you need is missing there, add a small, additive export and note it
in Deviations. New code goes in new files: for example `apps/key-office/apps/key/src/main/api/`,
`apps/key-office/packages/key-mcp/`, and a Rust crate if dispatch belongs in Rust.

Local sockets cannot be bound in your sandbox. Write the socket tests anyway, and test the
handlers in-process. Mark socket tests clearly, so the lead runs them outside.

## Plan

(Item 0 writes this.)

## Checklist

- [ ] 0 Investigate the catalogue and bridge, write the Plan above (design, transports, auth,
  dependencies with licences, test approach, Deviations), and replace this item with 12 to
  25 concrete items, each naming its test. Then tick this line and go straight on.

## Progress
