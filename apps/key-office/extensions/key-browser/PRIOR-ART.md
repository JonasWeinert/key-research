# Prior art and licences

`prior-art.json` is the record; `test/prior-art.test.mjs` checks it. This page explains it.

## What was taken

Nothing third-party is vendored, ported or copied into the extension or into the Rust code
behind it. Every listed project was either read for its approach or not used:

- **Read only:** Obsidian Web Clipper (side panel as the one surface), wikimedia/html-metadata
  (as a checklist of vocabularies), GhostText, text-field-edit and Harper (how to reach
  editors and keep undo). The panel, adapters, Docs paste, text-field insertion and metadata
  rules are original code written against public APIs and specifications.
- **Not used:** Defuddle, Readability, dom_smoothie, metascraper, trafilatura, htmldate and
  Citation.js. Key's existing `html_dom` parser and `web_meta` rules cover the page corpus.
  Citation formatting is Key's own `key-cite`.
- **Forbidden and not touched:** Zotero (including translators and its Google Docs
  integration), JabRef's extension, Overleaf, Omnivore, and anything else under GPL or AGPL.

So the packages in `dist/chrome` and `dist/firefox` ship only Key's code. They need no
third-party notice beyond Key's own licence.

## If something is ported or vendored later

Follow `vendor/README.md`:

1. Add the project to `ported` or `vendored` in `prior-art.json` with its exact upstream
   revision, licence, the notice file it ships in the package, the ordered patches (each with
   a one-line rationale) and the update command.
2. Keep upstream's licence text beside the copied file, and add the file to the package's
   notice.
3. Never take GPL or AGPL code. The test fails on such an entry.

## Rust dependencies added with favicons

`key-favicons` uses resvg/usvg 0.45.1 (Apache-2.0 OR MIT) with default features off,
tiny-skia (BSD-3-Clause), image 0.25.10 (MIT OR Apache-2.0) and base64 0.22.1
(MIT OR Apache-2.0). These are ordinary Cargo dependencies pinned by the lockfiles, not
vendored trees. The full dependency tree of `key-favicons` is MIT, Apache-2.0, BSD, Zlib or
Unlicense (`cargo tree -p key-favicons -f "{l}"`).

## Test-only packages

The real-editor adapter tests (a10-insert) install editors as devDependencies under
`test/editors`. These packages are never part of `dist/`. One of them, **ckeditor5 49.1.0,
is GPL-2.0-or-later**. The lead decided (2026-11-30) that it may stay only as a test-only
devDependency, loaded with licenseKey `GPL` in `test/editors/pages/ckeditor.mjs`. It must
never be bundled, copied from or shipped. `test/test-only-deps.test.mjs` (a10-insert) builds
both packages and fails on any CKSource banner, CKEditor engine class, other fixture-editor
code or build import from `test/editors`.
