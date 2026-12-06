# Vendored code

Third-party code kept in this repository stays identifiable as upstream plus Key's changes,
so moving to a new upstream release is routine.

- `vendor/upstream.json` records, for every tree here, where it came from: crate and version
  (or binary build), source URL, upstream commit and checksum. Trees Key wrote itself
  (`*-compat`) are marked `original`.
- A patched crate is pristine upstream (pruned of tests and docs) plus an ordered patch
  series in `vendor/patches/<name>/`. The `series` file lists the patches in order, each with
  a one-line rationale and whether it is (or should be) submitted upstream. Never edit the
  vendored tree directly: change or add a patch, then rebuild the tree.
- Crates are wired in with `[patch.crates-io]` in the workspace manifests (root `Cargo.toml`
  and `crates/key-desktop-host/Cargo.toml`), while dependents ask for the exact upstream
  version (`hayagriva = "=0.10.1"`). Dropping a fork is deleting its `[patch]` lines.
- `node tools/vendor-update.mjs update <name> --version X` fetches upstream X (Cargo's cache
  first, then crates.io), replaces the tree, re-applies the series (stops on any conflict),
  updates the pins and `upstream.json`, and runs the crate's tests (`cargo test -p key-cite`
  for hayagriva).
- `node tools/vendor-update.mjs verify <name>` fails when a tree has drifted from upstream +
  patches; `node tools/vendor-update.mjs check [--strict]` reports newer upstream releases
  (offline it warns and exits 0; `--strict` makes outdated or unchecked trees fail CI).
- Forks Key maintains as their own repositories are git submodules: `vendor/key-docx` is
  [JonasWeinert/key-docx](https://github.com/JonasWeinert/key-docx), Key's fork of
  [storytold/wordcraft](https://github.com/storytold/wordcraft) (the DOCX engine), and
  `vendor/key-pptx` is [JonasWeinert/key-pptx](https://github.com/JonasWeinert/key-pptx), Key's
  fork of [storytold/deckcraft](https://github.com/storytold/deckcraft) (the PPTX engine). They
  hold upstream plus engine patches only: Key's office host (`plugins/org.key.office/crates/key-office`, binary
  `key-office-host`) and editor UI (`plugins/org.key.office/ui/docx-ui`) are Key's own code and
  use the forks as path dependencies (docs/office/). There the patch series is each fork's own
  commits on top of upstream (`git log upstream/main..HEAD`; key-docx lists its engine changes in
  `docs/key/engine-changes.md`), so merging upstream stays a `git merge`. `upstream.json` records
  the pinned fork commit and the upstream commit it builds on. Change an engine in its fork, then
  `node tools/vendor-update.mjs update key-docx [--ref <commit>]` (or `key-pptx`) moves the pin
  (fetches the fork's `main`, records both commits, stages them, runs the back-end's tests in
  `plugins/org.key.office/crates/key-office`); `verify key-docx` checks the checkout is that clean commit, `check`
  reports a fork or upstream that moved. Key changes that wait to be committed in a fork are a pending series in
  `vendor/patches/<fork>/` (`patches` in `upstream.json`): `verify` and `update` fail when one no
  longer applies to the checkout, or has landed (then it leaves the series). key-docx's moves Read
  Aloud's generic parts into Key's `crates/key-speech`. Never commit edits inside a submodule from Key.
- craft-libs ([storytold/craft-libs](https://github.com/storytold/craft-libs), fetched by Cargo)
  is in lockstep: both forks pin one revision, and `plugins/org.key.office/crates/key-office/Cargo.toml` and its lock
  the same one, so the combined host builds each craft-libs crate once. `node
  tools/vendor-update.mjs check craft-libs` (offline; `check` and `build-backend.mjs` run it)
  fails when they differ. An upstream merge in one fork that moves craft-libs means the other
  fork follows (both upstreams track craft-libs `main`, usually a fast-forward) before Key pins
  either.
- Binaries (`vendor/pdfium`) record their build and checksums; `scripts/fetch-pdfium.sh`
  installs them.
- Data trees are fetched, not committed. `vendor/craft-i18n` is
  [storytold/craft-i18n](https://github.com/storytold/craft-i18n)'s Language data at the commit
  key-docx pins (`vendor/key-docx/craft-i18n.rev`; `upstream.json` records the same commit, the
  archive URL and checksums over the files kept). There are no patches: the files stay
  unmodified. Key keeps `language-data/` and the licences (not the interface catalogs), embeds it
  into key-office-host (`CRAFT_I18N_DIR` in `apps/key-office/apps/key/scripts/build-backend.mjs`),
  and builds the Language packs the app bundles (`language-packs/`, `Resources/language-packs`)
  from its `manifest.toml` (pinned URLs, SHA-256 and sizes) for `packs.locales`, Embeddable files
  only (LICENSES.md, Language data). `node tools/vendor-update.mjs fetch craft-i18n` makes the
  recorded tree and fails on any checksum mismatch (build-backend runs it); `update craft-i18n`
  follows a moved `craft-i18n.rev` (or a changed `packs.locales`), records the new checksums and
  runs `scripts/smoke-docx-language.cjs`; `verify` checks the commit matches key-docx's pin and
  the tree is unchanged; `check` reports a moved pin or upstream.

Not yet converted: `pdfium-render-tile` (its tile patch is described in `TILE_PATCH.md`) is still a
whole copy; its upstream version is recorded, and `check` reports newer releases.
