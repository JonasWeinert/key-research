# Golden screenshots

Pixel goldens are kept only for the review surfaces (docs/program/roadmap-2026-12.md §2.9). The
other screens' goldens (the flat set that was at the root of `specimens/`, and the launcher group)
were retired at checkpoint C1; new screens get a specimen that is looked at, not a golden.

## Groups (the merge gate's golden step)

A folder `specimens/<group>/` with a `golden.json` (the capture command) and a `baseline.json` is a
group. `node scripts/merge-gate.mjs --only golden` runs `apps/key-office/scripts/golden-gate.mjs`,
which captures every group fresh and compares it with its baseline (channel noise floor 12, zero
changed pixels). `node scripts/golden-gate.mjs --list` prints the groups without capturing.
Recapture one only on purpose (an intended visual change, or an OS rendering change), at a clean
commit, inspect every image, and record it in docs/program/tracker.md:

```sh
cd apps/key-office && node scripts/golden-gate.mjs --capture review
```

`review/`: the review screens (every stage, full panel, sheet and entry point; Default mode,
1440 wide, light and dark, 68 PNGs), from `scripts/review-specimen.cjs --golden` with the clock
fixed at the fixture's time, UTC and en-US. About a minute with its build.

To compare any change pixel by pixel without a checked-in golden, capture both commits with
`scripts/specimen-baselines.mjs` into fresh folders and run `scripts/specimen-diff.mjs` with
`KEY_BASELINES` and `KEY_SPECIMEN_SHOTS` naming them.
