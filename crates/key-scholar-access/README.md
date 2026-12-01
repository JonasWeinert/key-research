# key-scholar-access

The address of a scholarly article's PDF, built from the address of its page where the
publisher's own addresses make that possible (`direct_pdf`). Find PDF's open-access chain tries
it before the page; institutional access (org.key.access) offers it with its routes through the
desktop host's `metadata.scholarAccess` seam. The answer is a candidate: whoever fetches it
checks that a PDF came back. The crate asks nobody and writes nothing to disk.

`pdf.rs` is Key's own: each rule is a publisher's public address scheme, the link behind its own
"Download PDF".

The routing through the reader's institution (library proxies, publishers' institutional
sign-in addresses, institution search, the pause between fetches, and their data) moved to
org.key.access: `plugins/org.key.access/crates/key-access`, with its provenance notes.
