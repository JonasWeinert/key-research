# Official wording of risk-of-bias tools (vendored)

Key ships a tool's official wording only where its licence allows redistribution
(docs/program/review-v2.md §2.2), reproduced exactly and unmodified. The wording is never typed
in by hand: `plugins/org.key.review/scripts/rob-wording.mjs` extracts it from the official document the user
downloaded, writes `<tool>.json` (item id → text) here, records the source below and registers
the file in `src/rob/mod.rs` (`WORDING`). Run it again when a tool publishes a new version.

| Tool | Licence | Official document | Version | Retrieved | SHA-256 of the document |
|---|---|---|---|---|---|
