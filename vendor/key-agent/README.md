# key-agent

key-agent is an unofficial fork based on the T3 Code source code; it is not
affiliated with, endorsed by, or maintained by T3 Tools, Inc.

This local fork currently contains the pure provider selection and process kernel,
not a complete provider runtime. There is no Electron, web UI, asset or socket server.
Key-owned orchestration boundaries live in `crates/key-agent-core`.

Source paths are preserved. `upstream.json` pins exact source hashes and the upstream
commit. Changes are in `vendor/patches/key-agent/series`. Do not edit this generated
tree: edit a patch, then run `node tools/key-agent/update.mjs rebuild`.
Run `node tools/key-agent/update.mjs verify` to detect drift; `check` compares local
upstream HEAD. `check --fetch` watches origin/main without changing the fork, and
`update --fetch --ref <commit>` explicitly fetches and rebases.
The GitHub fork is created separately by the lead after user approval.
