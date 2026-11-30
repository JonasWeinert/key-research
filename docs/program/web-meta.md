# Shared web metadata extractor (A1 owns)

A1 started the extractor in `crates/key-store/src/web_meta/`. A4 should call
`store_web_meta_extract` with `{html, url}`; the response contains `candidate`
(Key ingest Candidate), `hints` (canonical, alternate, unapi), and `identifiers`.
This operation is pure Rust and performs no network requests or script execution.
A4 may collect rendered DOM HTML, but matching, registry lookup and field-origin
merging stay in Key. Coordinate changes through this contract; do not create a
second extractor. Inputs are bounded and URL hints accept HTTP(S) only.

`store_source_import_url` fetches public HTTP(S) through key-safe-http and imports
a readable offline page, copied image, or video link. `store_web_clip_import`
accepts `{url, html}` (or `htmlPath` for larger documents) and stores an inert
readable snapshot. `store_web_meta_apply` reconciles extracted metadata into an
existing id. All three use existing field origins/matching and wake the host's
existing registry enrichment worker. `store_web_meta_extract` also accepts
`htmlPath`: the control transport is limited to 1 MiB even though the parser can
read 8 MiB. Browser capture writes live HTML to a temporary file for this path.
Caption track hints use kind `captions`; video import fetches available WebVTT
tracks through the same safe client.
