# Golden screenshots

`specimens/` is the one golden screenshot set on main: every specimen surface Key's visual gate
compares, light and dark (196 PNGs at the root). `specimens/baseline.json` records the commit it was captured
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

## Groups (the merge gate's golden step)

A folder `specimens/<group>/` with a `golden.json` (the capture command) and a `baseline.json` is a
group. `node scripts/merge-gate.mjs --only golden` runs `apps/key-office/scripts/golden-gate.mjs`,
which captures every group fresh and compares it with its baseline (same noise floor, zero changed
pixels). A new group needs only its folder. Recapture one on purpose, at a clean commit:

```sh
cd apps/key-office && node scripts/golden-gate.mjs --capture review
```

`review/`: the review screens (every stage, full panel, sheet and entry point; Default mode,
1440 wide, light and dark, 68 PNGs), from `scripts/review-specimen.cjs --golden` with the clock
fixed at the fixture's time, UTC and en-US. About a minute with its build.
