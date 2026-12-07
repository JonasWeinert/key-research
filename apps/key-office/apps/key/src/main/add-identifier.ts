// Adding a source from a DOI, another identifier or a link, without a window: the launcher's and
// the menu bar's field. The same path as the Add sheet's identifier field
// (plugins/org.key.library/ui/add-identifiers.tsx): a link is first resolved to its DOI
// (`library.scholarly.lookup`), then `web_add_identifiers` looks it up and adds it. A link with no
// DOI is kept as a web page, as Quick Capture keeps one.

import { identifierKind } from "../shared/identifier-kind";
export { identifierKind };

export interface AddOutcome {
  status: "added" | "exists" | "notFound" | "invalid" | "failed";
  sourceId?: string;
  title?: string;
  message?: string;
  pdf?: boolean;
}

export interface AddDeps {
  /** A workspace host's command. */
  invoke<T>(command: string, args: Record<string, unknown>, workspaceId: string): Promise<T>;
  /** A catalogue action, unwrapped. */
  action<T>(name: string, params: Record<string, unknown>): Promise<T>;
  /** Settings › "Find a PDF when a source is added". */
  findPdf(): boolean;
}

/** `kind`: what the host read the text as (`web_read_identifiers`), when it was read already:
 *  then `raw` is the text the host reads back (a PMID as "PMID 123"). `findPdf` overrides the
 *  setting (the menu bar runs Find PDF itself, after the add, to show it). */
export async function addIdentifier(deps: AddDeps, workspaceId: string, raw: string, options: { kind?: string; findPdf?: boolean } = {}): Promise<AddOutcome> {
  const kind = options.kind ?? identifierKind(raw);
  if (!kind) return { status: "invalid", message: "Paste a DOI, an arXiv id, an ISBN or a link." };
  let text = raw.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, "");
  if (kind === "url") {
    const found = await deps.action<{ doi?: string } | null>("library.scholarly.lookup", { workspaceId, resource: text }).catch(() => null);
    if (!found?.doi) {
      // No DOI behind the link: the page itself becomes a source.
      const done = await deps.invoke<{ sourceId?: string; id?: string; title?: string } | null>(
        "source_ingest",
        { candidate: { kind: "web", itemType: "webpage", title: text, url: text }, origin: { kind: "capture", label: "Launcher", url: text }, target: { to: "library" } },
        workspaceId,
      );
      return { status: "added", sourceId: done?.sourceId ?? done?.id, title: done?.title ?? text };
    }
    text = found.doi;
  }
  const outcome = (await deps.invoke<AddOutcome[]>("web_add_identifiers", { text, collectionId: null, findPdf: options.findPdf ?? deps.findPdf() }, workspaceId))?.[0];
  return outcome ?? { status: "notFound", message: "Nothing was found for this identifier." };
}
