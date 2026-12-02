// The contract between @key/docx-ui and key-office-host's DOCX back-end: the office kit's shared
// protocol (`@key/office-kit/engine/protocol`: envelope, patches, input, pointer, render, cite) plus
// the DOCX back-end's own commands below. The host's serde types (plugins/org.key.office/crates/key-office/docx/src/protocol.rs)
// mirror both field for field (camelCase). Additive changes only.
export * from "@key/office-kit/engine/protocol";

declare module "@key/office-kit/engine/protocol" {
  interface HostCommands {
    // Panes and queries the ribbon/dialogs need (host may add more `query.*` as needed)
    /** Headings; `level` from 0 (Heading 1). `anchor` is Key's link anchor (`heading:<slug>`, numbered
     *  `-2`, `-3`… for repeats), the same `key-office-host --extract` gives the search index. */
    "query.outline": { args: { doc: DocId }; result: { level: number; text: string; page: number; target: unknown; anchor: string }[] };
    "query.comments": { args: { doc: DocId }; result: unknown[] };
    "query.revisions": { args: { doc: DocId }; result: unknown[] };
  }
}
