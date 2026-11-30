# Shared web metadata extractor (A1 owns)

A1 started the extractor in `crates/key-store/src/web_meta/`. A4 should call
`store_web_meta_extract` with `{html, url}`; the response contains `candidate`
(Key ingest Candidate), `hints` (canonical, alternate, unapi), and `identifiers`.
This operation is pure Rust and performs no network requests or script execution.
A4 may collect rendered DOM HTML, but matching, registry lookup and field-origin
merging stay in Key. Coordinate changes through this contract; do not create a
second extractor. Inputs are bounded and URL hints accept HTTP(S) only.
