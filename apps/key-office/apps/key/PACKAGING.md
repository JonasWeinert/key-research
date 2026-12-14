# Key desktop packaging

From `apps/key-office`, build the Key shell with `npm run build`. Then run `npm run dist:mac -w @key/electron`: it builds
the shared PDF/search host with the release profile first
(`npm run build:backend:release`, about 5 minutes from clean on an M-series Mac,
seconds when nothing changed) into `target/backend/release`.
Development runs keep using the debug host (`npm run build:backend`).

Release builds strip symbols from every host (`build-backend.mjs` sets it for all of the
workspaces alike). The release host is about 75 MB instead of 145 MB and much faster: on a 1,000-source
library, source pages 21 → 3 ms, tag index 26 → 3 ms, search 9 → 3 ms; indexing
three PDFs 29 s → 13 s (`node scripts/bench-host.cjs <debug host> <release host>`).

`dist:mac` makes an **unsigned development build**, using the optimized Rust host.
`dist:mac:signed` makes the same build signed with a Developer ID, hardened runtime,
notarized and stapled (see Signing below). Installer updates and cross-platform
qualification remain separate release work.

The package includes:

- The Key shell and the shared PDF reader.
- `Resources/backend/key-desktop-host` and PDFium's native library.
- No machine-learning models. The search model (EmbeddingGemma 2), the PDF
  layout model (PP-DocLayoutV4 int8) and the reader search model (Arctic Embed XS)
  are downloaded on first need from Key's pinned Hugging Face repositories
  (`JonasWeinert/key-*`, listed with sizes and SHA-256 in
  `crates/key-models/manifest.json`), verified and kept once per machine in
  `~/Library/Application Support/Key/models`. Settings › Search & indexing can
  download, remove or add them from a file (for computers without internet);
  `tools/models/README.md` covers publishing and the dev cache.
- Third-party notices for imported npm packages and the host's crates,
  Chromium notices, PDFium's licences and Key's licence.

llama.cpp: only `llama-server` and the libraries it loads are packaged
(`scripts/stage-llama.mjs` reads the list from the binaries). `app.asar` holds `out/main`,
`out/preload` and `out/renderer` only, so specimen builds left in `out/` stay out.

`dist:mac` ends with `scripts/check-package.mjs`, which fails when a Rust binary still has
symbols, when `app.asar` or `backend/llama` holds anything else, when `llama-server` does not
start, or when the bundle or one of its resources is over its size in
`scripts/package-budget.json`. When something is meant to grow, run
`node scripts/check-package.mjs --update` and commit the new budget.

Electron's 55 locale folders (47 MB) are kept on purpose: Chromium picks the browser's
language from them, so removing one would make websites in Key's browser fall back to English
for people who use that language.

The preparation step checks every resource before packaging and refuses to
package model weights. It does not replace an existing source library.
Workspaces and their SQLite databases live outside the application bundle.

PDF imports and text extraction use Key's Rust PDFium backend.

## Signing and notarization

`npm run dist:mac:signed` (from `apps/key-office`) runs the `dist:mac` steps with
`scripts/package-mac-signed.mjs` in place of the plain electron-builder call. That script checks
the certificate is in the keychain, has electron-builder sign every binary in the bundle with
hardened runtime and `build/entitlements.mac.plist` (JIT only), notarizes with a notarytool
keychain profile and staples the ticket, then checks the app with `codesign --verify --deep
--strict`, `stapler validate` and `spctl --assess`. `check-package.mjs` runs after it as usual.

- `KEY_MAC_IDENTITY`: the certificate without its "Developer ID Application: " prefix. If unset,
  `package-mac-signed.mjs` auto-selects when a single Developer ID Application certificate is
  installed in the keychain.
- `KEY_NOTARY_PROFILE`: the notarytool profile. Default `key-notary`.
- `KEY_NOTARIZE=0`: sign only. macOS then opens the app only through Open Anyway.

One-time setup on a Mac that signs: the Developer ID Application certificate and its private key
in the login keychain (`security find-identity -v -p codesigning` lists it), and the profile saved
with `xcrun notarytool store-credentials key-notary --apple-id <Apple ID> --team-id <TEAM_ID>`
and an app-specific password. Notarizing fails with HTTP 403 while the team has an
agreement to accept on developer.apple.com.

A signed build keeps its secrets in the Keychain instead of the local store
(`src/main/secrets.ts`, `isStablySigned`).

## Passkeys in the browser (signing)

Electron serves WebAuthn without a browser's passkey dialog (`main/browser/sign-in.ts`).
What works depends on the signature:

- Unsigned or ad-hoc (today): USB/NFC security keys only. Pages waiting for any other
  passkey get the bar's notice (Stop waiting, Continue in your browser, Bring sign-in over).
- Developer ID with a provisioning profile that grants keychain sharing: add
  `keychain-access-groups` = `<TEAM_ID>.dev.key.workspace.webauthn` to the app's entitlements
  (and embed the profile). Key reads its own entitlements at launch and calls
  `app.configureWebAuthn({ touchID })`, so pages can create and use Touch ID passkeys kept on
  this Mac (not synced; usable only in Key). `KEY_WEBAUTHN_KEYCHAIN_GROUP` overrides the group,
  `KEY_WEBAUTHN_TOUCHID=0` turns it off. Do not add the entitlement to an unsigned build: macOS
  refuses to launch an app claiming it without a profile.
- Not reachable from Electron 43: the phone QR code (hybrid) and iCloud Keychain or password
  manager passkeys for arbitrary sites. Chromium draws hybrid in Chrome's own UI layer, which
  Electron lacks; Electron 45's `platformPasskeys` and any AuthenticationServices helper
  serve only sites listed in Key's associated domains, unless Apple grants the
  `com.apple.developer.web-browser.public-key-credential` entitlement, which it issues to
  web browsers. `NSBluetoothAlwaysUsageDescription` is deliberately not set: without the QR
  code, Bluetooth gives Electron nothing to connect to and would only add a permission prompt.

## Vendored third-party code

Vendored crates are pristine upstream plus an ordered patch series, recorded in
`vendor/upstream.json` and updated with `node tools/vendor-update.mjs` (see `vendor/README.md`).
Run `node tools/vendor-update.mjs check` before a release to see newer upstream versions.
