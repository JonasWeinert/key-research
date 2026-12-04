# Golden screenshots

`specimens/` is the one golden screenshot set on main: every specimen surface Key's visual gate
compares, light and dark (196 PNGs). `specimens/baseline.json` records the commit it was captured
at and each image's SHA-256; `capture-environment.jsonl` records the browser.

Compare a change with it (channel noise floor 12, zero changed pixels allowed):

```sh
cd apps/key-office
KEY_BASELINES=/tmp/key-current node scripts/specimen-baselines.mjs   # every surface, at a clean commit
KEY_SPECIMEN_SHOTS=/tmp/key-current node scripts/specimen-diff.mjs   # KEY_BASELINES defaults to tests/golden/specimens
```

Recapture only on purpose (an intended visual change, or an OS rendering change), at a clean
commit, into a fresh folder, then replace this set in its own commit and record it in
docs/program/tracker.md:

```sh
KEY_BASELINES=/tmp/key-golden-new node scripts/specimen-baselines.mjs
```

Inspect every image before committing; capture is not approval.
