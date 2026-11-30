# key-agent

key-agent is an unofficial fork based on the T3 Code source code; it is not
affiliated with, endorsed by, or maintained by T3 Tools, Inc.

This tree is what Key takes from the fork (github.com/JonasWeinert/key-agent, branch
`key`): the upstream protocol clients for Codex's app server (`effect-codex-app-server`)
and the Agent Client Protocol (`effect-acp`), the provider process kernel, and Key's
headless runtime in `packages/key-agent-runtime`. It has no Electron, web UI, assets or
socket server. Claude Code runs as the user's installed `claude` CLI; no Anthropic SDK
is included. Key-owned state, tool selection and approvals live in `crates/key-agent-core`.

Source paths are preserved. `upstream.json` pins exact source hashes and the upstream
commit. Changes are in `vendor/patches/key-agent/series`; patches 0003 onwards are the
fork's `key` branch commits (`git diff <notice commit> key -- <paths>` in
target/t3code-upstream). Do not edit this generated tree: change the fork, export the
patch, then run `node tools/key-agent/update.mjs rebuild`.
Run `node tools/key-agent/update.mjs verify` to detect drift; `check` compares local
upstream HEAD. `check --fetch` watches origin/main without changing the fork, and
`update --fetch --ref <commit>` explicitly fetches and rebases.
`node tools/key-agent/runtime-build.mjs` bundles the runtime (its locked dependencies
install outside this tree); `node tools/key-agent/audit.mjs <node_modules>` checks the
shipped files and every runtime package's licence.
