// Adapter only: the D1 wire parser/builder is A3's shared outside-Key port.
import * as links from "../../../../../sites/cite/shared/links.ts";
export { build, parse, citationItems } from "../../../../../sites/cite/shared/links.ts";
export function citationHref(citation: { href: string; ids?: string[]; workspace?: { id: string } }): string {
  try {
    const url = new URL(citation.href), link = links.parse(url.origin, citation.href), items = links.citationItems(link, citation.href);
    if (url.hash || (citation.workspace && link.workspaceId !== citation.workspace.id) || (citation.ids && JSON.stringify(items.map(item => item.id)) !== JSON.stringify(citation.ids))) throw Error("Citation identity mismatch");
    const group = url.searchParams.get("cite"), g = links.linkGroup(citation.href), n = url.searchParams.get("n");
    if (n !== null) links.linkWorks(citation.href, items.length);
    // One link per work: the citation's group and this link's works travel with it.
    return links.build(url.origin, link) + (group === null ? "" : "&cite=" + encodeURIComponent(group).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)) + (g ? `&g=${g}` : "") + (n === null ? "" : `&n=${encodeURIComponent(n)}`);
  } catch { throw Error("Key returned an invalid citation link"); }
}
/** A citation as Key wrote it, one link per work (`pieces`, and `html` and `markdown` written by
 *  Key's citation module), once every link is checked; undefined for a citation without pieces. */
export function citationWritten(citation: { text: string; pieces?: { text: string; href?: string }[]; html?: string; markdown?: string; ids?: string[]; workspace?: { id: string } }): { html: string; markdown: string } | undefined {
  const pieces = Array.isArray(citation.pieces) ? citation.pieces : [];
  if (!pieces.length || typeof citation.html !== "string" || typeof citation.markdown !== "string" || pieces.map(p => p.text).join("") !== citation.text) return undefined;
  for (const p of pieces) if (p.href && !citationHref({ ...citation, href: p.href }).startsWith("https://")) throw Error("Key returned an invalid citation link");
  return { html: citation.html, markdown: citation.markdown };
}
