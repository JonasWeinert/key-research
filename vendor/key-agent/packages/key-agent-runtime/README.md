# @key-agent/runtime

key-agent is an unofficial fork based on the T3 Code source code; it is not
affiliated with, endorsed by, or maintained by T3 Tools, Inc.

The headless provider runtime Key starts and supervises. It speaks Key's framed
stdio protocol (four-byte little-endian length, JSON control frame) and runs the
user's own agent tools:

- Codex through `codex app-server`, using `packages/effect-codex-app-server`.
- Claude Code through the installed `claude` CLI in stream-json mode. Permission
  prompts arrive as `can_use_tool` control requests and go to Key's approvals.
  No Anthropic SDK is bundled.
- Any Agent Client Protocol agent, using `packages/effect-acp`.

`node build.mjs <outdir>` bundles `src/main.ts` and `src/index.ts`; `effect`
(MIT) is the only third-party package in the bundle. Dependencies install
standalone: `pnpm install --frozen-lockfile` in this directory.

Commands: `runtime.capabilities`, `providers.detect`, `session.start`,
`turn.send`, `turn.interrupt`, `approval.respond`, `session.stop`. Events arrive
as `agent.event` (see `src/types.ts`). `KEY_AGENT_PATH` replaces the directories
searched for agent tools.
