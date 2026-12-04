# Official wording of risk-of-bias tools (vendored)

Key ships a tool's official wording only where its licence allows redistribution
(docs/program/review-v2.md §2.2), reproduced exactly and unmodified. The wording is never typed
in by hand: `plugins/org.key.review/scripts/rob-wording.mjs` extracts it from the official document the user
downloaded, writes `<tool>.json` (item id → text) here, records the source below and registers
the file in `src/rob/mod.rs` (`WORDING`). Run it again when a tool publishes a new version.

The CASP checklists are whole packages built from CASP's Word forms by
`plugins/org.key.review/scripts/casp-packages.mjs` (title, instructions, sections, questions,
hints and answer options verbatim; `casp-sources.json` names each form's address and the day it
was downloaded). To update: download the new form from casp-uk.net into
`rob-tools/downloads/casp-<checklist>-<version>/checklist.docx`, add its addresses to
`casp-sources.json` and run the script (`--check` verifies the shipped packages against the
forms). Key applies no patches to any vendored wording.

JBI's critical appraisal checklists may be used for research but not redistributed, so their
packages (`rob-tools/jbi-*.json`, built by `plugins/org.key.review/scripts/jbi-packages.mjs`)
carry no wording: only Key's own short labels, with a link to JBI's forms
(https://jbi.global/critical-appraisal-tools) for the questions and guidance.

| Tool | Licence | Official document | Version | Retrieved | SHA-256 of the document |
|---|---|---|---|---|---|
| RoB 2 | CC BY-NC-ND 4.0 | rob2-template-2019-08-22.docx (https://www.riskofbias.info/welcome/rob-2-0-tool/current-version-of-rob-2) | 2019-08-22 | 2026-12-01 | `b79474c4fed5cfd666110ebf118f8db9c36747f97362c2d4e93ecb540b294bf6` |
| AMSTAR 2 | CC BY 4.0 | shea2017-bmj-amstar2.html (https://amstar.ca/Amstar-2.php) | 2017 | 2026-12-01 | `905e77edba20752deb53e6423e3477be4d2857e4bf92f72bce6633362bc0824a` |
| ROBINS-I | CC BY-NC-ND 4.0 | robins-i-template-2016-09-19.docx (https://www.riskofbias.info/) | 2016-09-19 | 2026-12-01 | `f61764fc762aca71ada68da232d2f5fadaa8b19c90bd467d49c547975b7d0355` |
| ROBINS-E | CC BY-NC-ND 4.0 | robins-e-template-2024-03-24.docx (https://www.riskofbias.info/) | 2024-03-24 | 2026-12-01 | `c5465b4f93a049d50a49c3382b3eb68b5c017029e6d6b37f7f6ad06dfec9a407` |
| ROBINS-I V2 (draft) | CC BY-NC-ND 4.0 | robins-i-v2-template-2025-11-20.docx (https://www.riskofbias.info/welcome/robins-i-v2) | 2025-11-20-draft | 2026-12-01 | `ea9502029980481756e5befcbe7cef2e7999dec53811b83ee47873bac65d04b7` |
| CASP Checklist: For case control studies | CC BY-NC-SA 4.0 | casp-case-control-study-october-2026/checklist.docx (https://casp-uk.net/casp-checklists/CASP-checklist-case-control-study-October%202026.docx) | October 2026 | 2026-12-01 | `a57447d3a9d06be304f5f5b3a84f76f0993989955f479fabf9130d04b5892c25` |
| CASP Checklist: For clinical prediction rule | CC BY-NC-SA 4.0 | casp-clinical-prediction-rule-2024/checklist.docx (https://casp-uk.net/casp-checklists/CASP-checklist-clinical-prediction-rule-2024.docx) | 2024 | 2026-12-01 | `0c0ab5af4068251a068d92341e7348ea59a1fb1823b98307379a7c4ddbff2ff3` |
| CASP Checklist: For Cohort Studies | CC BY-NC-SA 4.0 | casp-cohort-study-2024/checklist.docx (https://casp-uk.net/casp-checklists/CASP-checklist-cohort-study-2024.docx) | 2024 | 2026-12-01 | `f602c89821d2072be639b7e4e926730eaebc185d1dbea7a1beba538dfaab435f` |
| CASP Checklist: For Descriptive/Cross-Sectional Studies | CC BY-NC-SA 4.0 | casp-cross-sectional-study-2024/checklist.docx (https://casp-uk.net/casp-checklists/CASP-checklist-cross-sectional-study-2024.docx) | 2024 | 2026-12-01 | `81d731ce171dcc83f6e5f355a6b6f41c24aacf1a31cafe69ef77db62afec4218` |
| CASP Checklist: For diagnostic test studies | CC BY-NC-SA 4.0 | casp-diagnostic-test-2024/checklist.docx (https://casp-uk.net/casp-checklists/CASP-checklist-diagnostic-test-2024.docx) | 2024 | 2026-12-01 | `0fb6f941f988593ca3553d72935d04f9d46425ffcf45e59b92bcefacc411cc36` |
| CASP Checklist: For economic evaluations | CC BY-NC-SA 4.0 | casp-economic-evaluation-2024/checklist.docx (https://casp-uk.net/casp-checklists/CASP-checklist-economic-evaluation-2024.docx) | 2024 | 2026-12-01 | `105fcb51a4d0036afb54cdbbd0b7140d03bafc69379b8d149ef42366ea7ef1dd` |
| CASP Checklist: For Qualitative Research | CC BY-NC-SA 4.0 | casp-qualitative-2024/checklist.docx (https://casp-uk.net/casp-checklists/CASP-checklist-qualitative-2024.docx) | 2024 | 2026-12-01 | `203fb059b78a908b1cb6f812271dc5bb732986e04ecd82e3858b5cdbd502f8d4` |
| CASP Checklist: For Randomised Controlled Trials (RCTs) | CC BY-NC-SA 4.0 | casp-randomised-controlled-trials-rct-2024/checklist.docx (https://casp-uk.net/casp-checklists/CASP-checklist-randomised-controlled-trials-RCT-2024.docx) | 2024 | 2026-12-01 | `028af0ce193e577cfaf669c9387fd29131a34dc135b07871376951b20e43eae5` |
| CASP Checklist: For systematic reviews | CC BY-NC-SA 4.0 | casp-systematic-reviews-checklist-2024/checklist.docx (https://casp-uk.net/casp-checklists/CASP-checklist-systematic-reviews-checklist-2024.docx) | 2024 | 2026-12-01 | `397ccb8af782e2302c7fa5e3f75e85912d9f4a79be9b57159b391b7045f35de9` |
| CASP Checklist: For systematic reviews with meta-analysis of randomised controlled trials (RCTs) | CC BY-NC-SA 4.0 | casp-systematic-reviews-meta-analysis-rct-checklist-2024/checklist.docx (https://casp-uk.net/casp-checklists/CASP-checklist-systematic-reviews-meta-analysis-rct-checklist-2024.docx) | 2024 | 2026-12-01 | `d3a28211900ff28ede0b77aefeccd97a7e2b2615b99b67846a95323b81b209b2` |
| CASP Checklist: For systematic reviews with meta-analysis of observational studies | CC BY-NC-SA 4.0 | casp-systematic-reviews-observational-studies-checklist-2024/checklist.docx (https://casp-uk.net/casp-checklists/CASP-checklist-systematic-reviews-observational-studies-checklist-2024.docx) | 2024 | 2026-12-01 | `247bdbed2c5f1983f80c70434bbb170c83a32590d01dfd8197a455da49a28b5c` |

- CASP: the form "CASP Checklist: For Cohort Studies" names another checklist in its own citation example ("qualitative studies"); a template copy error at CASP. The package takes its name from the form's title.
- CASP: the form "CASP Checklist: For Qualitative Research" names another checklist in its own citation example ("systematic reviews with meta-analysis of randomised controlled trials (RCTs)"); a template copy error at CASP. The package takes its name from the form's title.
