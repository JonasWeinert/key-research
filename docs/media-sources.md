# Media sources

Web pages, images and videos are ordinary library sources. URL/file imports, paste/drop
and browser clipping reuse source matching, field origins, attachments, annotations, notes
and citations. Saved pages keep the existing `web` kind; CSL's `webpage` type is separate.

## Import and metadata

`crates/key-store/src/web_meta/` is the single ranked HTML extractor. It reads Highwire,
Dublin Core, JSON-LD, COinS, Open Graph and link/unAPI hints, then fallback DOI/arXiv/PMID/ISBN
evidence. Explicit page metadata wins over identifiers in a reference list. Rust's existing
lookup workers enrich identifiers and ingest preserves hand edits and field provenance.
Electron and the extension collect DOM/capture bytes and pass temporary file paths to Rust.
No Zotero translator code is used.

Local image/video imports retain content-addressed copies. Remote image imports use the
safe HTTP layer; remote videos retain their URL and metadata. Available caption tracks,
WebVTT and SRT become ordered transcript cues and timed search text. A web import stores a
readable offline snapshot. Public HTML imports accept UTF-8 up to 8 MiB; the readable copy
preserves text, structure and safe links, without the original site's styling/image assets.
Browser capture can retain a richer snapshot. Authenticated media requires an accessible
public URL or a local file; the extension has a separate authenticated PDF upload path.

## Readers and annotations

The saved-page reader uses a scriptless, no-network sandbox frame. Text highlights use
quote/position selectors. Image readers provide fit, zoom, pan, rotate and normalized
rectangular regions. Video readers support local browser-decodable files and allowlisted
YouTube/Vimeo embeds, playback speed, seeking, timestamps/ranges and a following transcript.
Comments appear in the shared annotation list. Source links carry `#t=…` or `#region=…`;
notes/search can reveal their anchors and citations retain the source's identity.

Typed validation/persistence lives in `crates/key-store/src/media/`; host operations live
in `crates/key-desktop-host/src/media_commands.rs`. Key commands include
`store_media_import_file`, `store_source_import_url`, `store_web_clip_import`,
`store_web_meta_extract`, `store_media_get`, `store_media_save`, `store_media_annotations`,
`store_media_captions_parse`, `store_media_anchor_parse` and `store_media_link`.
Media viewer commands register in the shared renderer registry with focused-tab ownership.

## Verification and visual status

Metadata, caption, anchor, import/search and real host-boundary fixture tests pass. The
extension's academic fixture produces the expected title, DOI, year and journal through
the shared Rust clip operation. Renderer tests exercise zoom/regions, playback/transcript
models, annotations, routing and focused/remapped commands.

From `apps/key-office`, run `npm run specimen:shots -w @key/electron -- --build-only` to
build all specimens without Chrome. The reviewer runs the same command without
`--build-only` outside this sandbox. It plans `web-reader`, `image-viewer` and `video-player`
light/dark PNGs under `/tmp/key-specimens/`; see its `manifest.json`.

The integrated images have not been captured or inspected in A9. They cannot establish
native file-protocol byte ranges, platform codecs, live provider APIs/captions, authenticated
capture, registry results or accessibility speech. HEIC/TIFF and unsupported video codecs
retain their original files and can report that the reader cannot display them.

Dependencies reuse the repository's Rust stack (MIT/Apache-2.0; SQLite public domain), React/Vitest
(MIT) and Playwright (Apache-2.0). `url` is MIT OR Apache-2.0. No player package or vendored
translator was added. Historical implementation/test evidence: [A1 progress](program/a1-media.md).
