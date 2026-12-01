# Official wording of risk-of-bias tools (vendored)

Key ships a tool's official wording only where its licence allows redistribution
(docs/program/review-v2.md §2.2), reproduced exactly and unmodified. The wording is never typed
in by hand: `plugins/org.key.review/scripts/rob-wording.mjs` extracts it from the official document the user
downloaded, writes `<tool>.json` (item id → text) here, records the source below and registers
the file in `src/rob/mod.rs` (`WORDING`). Run it again when a tool publishes a new version.

| Tool | Licence | Official document | Version | Retrieved | SHA-256 of the document |
|---|---|---|---|---|---|
| RoB 2 | CC BY-NC-ND 4.0 | rob2-template-2019-08-22.docx (https://www.riskofbias.info/welcome/rob-2-0-tool/current-version-of-rob-2) | 2019-08-22 | 2026-12-01 | `b79474c4fed5cfd666110ebf118f8db9c36747f97362c2d4e93ecb540b294bf6` |
| AMSTAR 2 | CC BY 4.0 | shea2017-bmj-amstar2.html (https://amstar.ca/Amstar-2.php) | 2017 | 2026-12-01 | `905e77edba20752deb53e6423e3477be4d2857e4bf92f72bce6633362bc0824a` |
| ROBINS-I | CC BY-NC-ND 4.0 | robins-i-template-2016-09-19.docx (https://www.riskofbias.info/) | 2016-09-19 | 2026-12-01 | `f61764fc762aca71ada68da232d2f5fadaa8b19c90bd467d49c547975b7d0355` |
| ROBINS-E | CC BY-NC-ND 4.0 | robins-e-template-2024-03-24.docx (https://www.riskofbias.info/) | 2024-03-24 | 2026-12-01 | `c5465b4f93a049d50a49c3382b3eb68b5c017029e6d6b37f7f6ad06dfec9a407` |
| ROBINS-I V2 (draft) | CC BY-NC-ND 4.0 | robins-i-v2-template-2025-11-20.docx (https://www.riskofbias.info/welcome/robins-i-v2) | 2025-11-20-draft | 2026-12-01 | `ea9502029980481756e5befcbe7cef2e7999dec53811b83ee47873bac65d04b7` |
