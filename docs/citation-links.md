# Citation links

Inserted/exported citation hyperlinks point to Key's public reference page:

```text
https://<cite-host>/r/<public-id>?k=<source-id>&w=<workspace-id>&m=<metadata>
```

Public identifiers use `doi:`, `isbn:`, `arxiv:`, `pmid:`, `pmcid:` or `url:`, URL-encoded;
`-` means none is available. Source/workspace IDs are opaque. Metadata is base64url of a
compact public CSL-JSON subset, bounded to 1,536 bytes before encoding. Long fields are
shortened; private abstracts and unrelated source properties are excluded. Multi-work
citations retain a `cite` parameter for groups, locators, prefixes/suffixes and author modes.

## Shared contract and integration

`crates/key-cite/src/links.rs` owns the Rust builder/parser and metadata budget. Every
inside-Key surface obtains links through that service; the independent Office workspace
compiles the same source. `sites/cite/shared/links.ts` is the outside-Key port for the static
site and extension. Both use `shared/fixtures.json`. The extension validates/rebuilds links
through that port before linked Markdown/DOM/ProseMirror/Docs insertion.

There is one default origin in `sites/cite/shared/config.json`, with the single app setting
`citationHost` as an HTTPS-origin override. The checked-in workers.dev address is provisional:
the review/deployment owner must set the linked account's actual origin before sharing
production links. Nothing has been deployed by these streams. See the
[static-site build/deployment README](../sites/cite/README.md).

The host exposes `store_cite_links` and `store_cite_resolve`. The latter prepares an existing
source or an add offer without writing. `key://cite/…` opens the owning source/workspace when
available; otherwise Key offers the existing source-ingest move. Notes and DOCX retain their
citation objects, with the public href as hyperlink/export data. Copy Link, Markdown/HTML,
Office refresh and legacy link recognition preserve their semantics. Explicit Pandoc export
remains available; unsupported complex groups/anchors retain their hyperlink to avoid loss.

## Public page

`sites/cite` builds framework-free static assets, a Workers static-assets config and an
explainer. It decodes URL data, attempts to open Key once, then shows the reference,
identifier/registry/publisher links and a manual app retry. It uses no tracker, external
font/script or server-side metadata lookup. Untrusted text and URLs are validated.

Without JavaScript a static document cannot interpolate its URL into reference text. The
noscript fallback explains the encoded identifier and links to registries; it does not
pretend to decode the per-work metadata. The web reference is a plain reference, not a
complete CSL style processor.

## Verification and visual status

Rust/TypeScript wire fixtures, byte/Unicode budgets, groups, deep-link/add-offer, note/Office
recognition and export tests pass. The packaged extension ports also pass the shared fixtures,
and its actual picker submit path validates D1. The Office citation-source harness passes;
full engine save/reopen remains unverified where the engine submodules are absent.

From `apps/key-office`, `npm run specimen:shots -w @key/electron -- --build-only` builds
reference, no-JS, explainer and add-offer specimens. Default execution outside the sandbox
captures their light/dark PNGs under `/tmp/key-specimens/`. The fixture records deep-link
intent while blocking OS app activation. A9 has not captured/inspected these images;
installed-app activation, protocol prompts, production Cloudflare routing and accessibility
speech remain outside these checks.

Dependencies reuse serde/url/base64 (MIT OR Apache-2.0), TypeScript (Apache-2.0), esbuild/
Vitest (MIT) and Playwright (Apache-2.0). [A3 progress](program/a3-citations.md) retains the
historical verification record.
