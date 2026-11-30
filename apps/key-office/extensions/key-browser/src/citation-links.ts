// Adapter only: the D1 wire parser/builder is A3's shared outside-Key port.
import * as links from "../../../../../sites/cite/shared/links.ts";
export { build, parse, citationItems } from "../../../../../sites/cite/shared/links.ts";
export function citationHref(citation: { href: string; ids?: string[]; workspace?: { id: string } }): string {
  try {
    const url = new URL(citation.href), link = links.parse(url.origin, citation.href), items = links.citationItems(link, citation.href);
    if (url.hash || (citation.workspace && link.workspaceId !== citation.workspace.id) || (citation.ids && JSON.stringify(items.map(item => item.id)) !== JSON.stringify(citation.ids))) throw Error("Citation identity mismatch");
    const group = url.searchParams.get("cite");
    return links.build(url.origin, link) + (group === null ? "" : "&cite=" + encodeURIComponent(group).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`));
  } catch { throw Error("Key returned an invalid citation link"); }
}
