# Key citation pages

A static reference viewer for D1 links. No runtime dependencies, API, cookies, trackers,
external fonts or network lookups. The source metadata is public URL data, not an access
credential. No deployment has been performed by this stream.

## Build and verify

Use the existing Node 22 and installed `apps/key-office/node_modules`:

```sh
node sites/cite/build.mjs
cd sites/cite
npm test
KEY_CITE_OUT_DIR=/tmp/a3-cite-dist node build.mjs
node --experimental-strip-types specimen.mjs
```

The build produces `sites/cite/dist/`, which any static host can serve. Route `/r/*` to
`index.html` without changing the URL. Preserve encoded slashes in the public identifier.
`about.html` explains sharing, provenance, limitations and URL privacy. The headless
specimen fulfils requests directly from `/tmp/a3-cite-dist`; it binds no socket and writes
light/dark/mobile/no-JS screenshots under `/tmp/a3-cite-*.png`. It checks safe rendering,
keyboard access and the app-open iframe. It never launches the installed Key app.

## Deployment handoff (Claude, after review)

`wrangler.jsonc` is an assets-only Cloudflare Worker config. It uses
[`assets.not_found_handling = single-page-application`](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/)
and disables HTML canonicalisation so identifiers and `about.html` keep their paths.
The `_headers` asset supplies CSP and no-referrer headers. Review with the linked account,
then deploy the built folder with Wrangler from this directory. Do not add a Worker server
or database. This stream must not deploy or modify the linked account.

**Before sharing production links**, replace the provisional origin in
`shared/config.json` with the actual `https://key-cite.<account-subdomain>.workers.dev`
address, or an assigned custom domain, and rebuild Key and the extension. The account's
subdomain is not present in this checkout; `https://key-cite.workers.dev` is provisional,
not a claim of an existing deployment. Key's app settings JSON can override it with the
single `citationHost` setting (an HTTPS origin, no path). The site parses its own origin.
Retain old domains when changing hosts: existing exported links need them to keep working.

## Wire contract and A4 integration

Rust owns building links inside Key: `key_cite::links::{build,parse,citation_href}`.
The host's `store_cite_links` command takes `{workspaceId, citations:[{items:[{id,
locator?,label?,prefix?,suffix?,suppressAuthor?,authorOnly?,narrative?}]}], cslItems?}`
and returns one public href per group. The selected library supplies metadata; embedded
CSL-JSON is used for document-only works. App settings supply the configured origin.

Outside Key, A4 can bundle `shared/links.ts` and import `shared/config.json`. Use
`build(origin, {publicId:publicId(csl),keyId,workspaceId,metadata:compactMetadata(csl)})`.
If inserting a citation group, append the percent-encoded compact `cite` array as Key
already does. Tests in `shared/links.test.ts` and Rust consume `shared/fixtures.json`.
Canonical metadata JSON sorts keys recursively, encodes UTF-8 in unpadded base64url and
fits in 1536 bytes. Keep the fixture tests together when updating the contract.

`store_cite_render` also returns `hrefs` alongside its formatted citations when given a
`workspaceId`. `store_cite_resolve {workspaceId,url}` resolves a `key://cite/…` link in the
selected library and answers `{sourceId,anchor,sourceWorkspaceId,publicId,title,candidate,
canAdd}`. A null `sourceId` is an offer, not an automatic import. The renderer passes that
candidate to the existing `source_ingest` move only after Add to library.

For focused Rust checks without the absent Office engine submodules:

```sh
cargo test -p key-cite links::tests --lib
cargo test -p key-cite --test link_priority citation_links_bypass_background_work
cargo test -p key-biblio md_export::tests --lib
cargo test --manifest-path sites/cite/office-link-tests/Cargo.toml --offline
```

The add-source sheet has its own static specimen:

```sh
cd apps/key-office/apps/key
../../node_modules/.bin/vite build --config citation-specimen.vite.config.ts --outDir /tmp/a3-citation-offer-dist --emptyOutDir
cd ../..
node scripts/citation-specimen.cjs
```

No socket or Electron window is used.

`key://cite/…` includes k/w/m so a missing source can be offered to the library using the
existing source move, without pretending that an opaque ID is globally accessible.

## Static-site limits

Without JavaScript, HTML cannot interpolate the current URL into a per-work link. The
noscript section explains how to read the encoded identifier and links to the registries.
The public page offers a plain reference, not a complete CSL style processor. Browser/OS
protocol prompts, installed-app activation, screen-reader speech and Cloudflare routing
require review beyond screenshots. No external resource is requested until a user follows
an original-source link or chooses to open Key (one automatic attempt is made as well).
