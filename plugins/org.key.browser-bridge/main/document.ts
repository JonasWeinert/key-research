import type { DocumentInput, DocumentItem } from "./extension-api";
import type { RunAction } from "./sources";
type Source = { id: string; title?: string; creators?: { family?: string; given?: string; literal?: string }[]; year?: number | null };
type Piece = { text: string; href?: string };
type Rendered = { citations: { text: string; pieces?: Piece[]; group?: string; written?: { html?: string; markdown?: string } }[]; bibliography?: { entries: { id: string; text: string }[]; text: string; html: string }; missing: string[]; hrefs?: string[]; style?: unknown; noteStyle?: boolean };

type Group = { links: number[]; group?: string | null; items: Record<string, unknown>[]; text: string; legacy: boolean; repair: boolean };
type Citation = DocumentInput["citations"][number] & { links?: string[]; group?: string; repair?: boolean };

/** One link per work: a document's links of one citation (adjacent, one group) joined back into
 *  it, as Key's citation module reads them (library.cite.group). */
async function grouped(action: RunAction, input: DocumentInput): Promise<Omit<DocumentInput, "citations"> & { citations: Citation[] }> {
  const linked = input.citations.map((c, i) => ({ c, i })).filter(x => x.c.href);
  if (!linked.some(x => /[?&]g=/.test(x.c.href!))) return input;
  const links = linked.map((x, k) => ({ href: x.c.href!, text: x.c.text, ...(k > 0 && linked[k - 1].i === x.i - 1 && typeof x.c.between === "string" ? { between: x.c.between } : {}) }));
  const { groups } = await action<{ groups: Group[] }>("library.cite.group", { links });
  const joined = new Map<number, Citation>(), skip = new Set<number>();
  for (const g of groups) {
    const members = g.links.map(n => linked[n]);
    if (!members.length) continue;
    const items = g.items.map(i => ({ ...(i.id ? { id: String(i.id) } : {}), ...Object.fromEntries(["locator", "label", "prefix", "suffix"].filter(k => typeof i[k] === "string").map(k => [k, i[k] as string])), ...(i.suppressAuthor === true ? { suppressAuthor: true } : {}) }));
    joined.set(members[0].i, { ...members[0].c, text: g.text, items: items.length ? items : members[0].c.items, links: members.map(m => m.c.id), ...(g.group ? { group: g.group } : {}), ...(g.repair ? { repair: true } : {}) });
    for (const m of members.slice(1)) skip.add(m.i);
  }
  return { ...input, citations: input.citations.flatMap((c, i) => (skip.has(i) ? [] : [joined.get(i) ?? c])) };
}

const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();
/** Entries in one list and not the other, compared as text: what an update would change. */
function difference(current: string[], next: string[]) {
  const have = new Set(current.map(e => e.replace(/\s+/g, " ").trim().toLowerCase()));
  const want = new Set(next.map(e => e.replace(/\s+/g, " ").trim().toLowerCase()));
  return [...want].filter(e => !have.has(e)).length + [...have].filter(e => !want.has(e)).length;
}

/**
 * The browser panel's Document view: which library source each cited item is, every
 * citation formatted again in the chosen style, and the bibliography with its pending
 * changes. Rust resolves cite keys, formats and builds links; this only joins the answers.
 */
export async function documentState(action: RunAction, workspace: { id: string; name: string }, raw: DocumentInput) {
  const input = await grouped(action, raw);
  const keys = [...new Set(input.citations.flatMap(c => c.items.filter(i => !i.id && i.key).map(i => i.key!)))];
  const found = keys.length ? await action<(string | null)[]>("library.citationKey.sources", { workspaceId: workspace.id, keys }) : [];
  const byKey = new Map(keys.map((key, i) => [key, found[i] ?? undefined]));
  const resolve = (item: DocumentItem) => item.id ?? (item.key ? byKey.get(item.key) : undefined);
  const ids = [...new Set(input.citations.flatMap(c => c.items.map(resolve)).filter((id): id is string => !!id))];
  const page = ids.length ? await action<{ items: Source[] }>("library.source.list", { workspaceId: workspace.id, ids, limit: ids.length, offset: 0 }) : { items: [] };
  const sources = new Map(page.items.map(s => [s.id, s]));
  const option = ({ id: _id, key: _key, ...rest }: DocumentItem) => rest;
  // Citations whose sources Key holds; the rest are shown as missing and left alone.
  const renderable = input.citations.map(c => c.items.map(i => ({ item: i, id: resolve(i) })).filter(x => x.id && sources.has(x.id)));
  const style = { ...(input.style ? { style: input.style } : {}), ...(input.locale ? { locale: input.locale } : {}) };
  let rendered: Rendered | undefined, bibtex: string | undefined;
  if (input.service === "overleaf") {
    if (ids.length) bibtex = await action<string>("library.bibliography.copy", { workspaceId: workspace.id, ids: ids.filter(id => sources.has(id)), format: "bibtex" });
  } else {
    const citations = renderable.map((r, i) => ({ r, group: input.citations[i].group })).filter(x => x.r.length).map(({ r, group }) => ({ items: r.map(x => ({ id: x.id!, ...option(x.item) })), ...(group ? { group } : {}) }));
    rendered = await action<Rendered>("library.cite.render", { workspaceId: workspace.id, citations, bibliography: true, links: true, as: ["html", "markdown"], ...style });
  }
  let at = 0;
  const citations = input.citations.map((c, index) => {
    const usable = renderable[index].length > 0, out = usable && rendered ? rendered.citations[at] : undefined, href = usable && rendered ? rendered.hrefs?.[at] : undefined;
    if (usable && rendered) at++;
    const items = c.items.map(i => {
      const id = resolve(i), source = id ? sources.get(id) : undefined;
      if (!source) return { ...(i.id ? { id: i.id } : {}), ...(i.key ? { key: i.key } : {}), missing: true };
      const authors = (source.creators ?? []).map(p => p.family || p.literal || p.given || "").filter(Boolean);
      return { id: source.id, ...(i.key ? { key: i.key } : {}), title: source.title || "Untitled source", authors, ...(source.year ? { year: source.year } : {}) };
    });
    // One link per work: the citation's links as Key wrote them, its first link standing for it.
    const written = out?.pieces?.length && out.written?.html && out.written?.markdown ? { pieces: out.pieces, html: out.written.html, markdown: out.written.markdown, href: out.pieces.find(p => p.href)?.href ?? href } : undefined;
    return { id: c.id, text: out?.text ?? c.text, ...(href ? { href } : {}), ...(written ?? {}), ...(c.links ? { links: c.links } : {}), changed: !!out && (!same(out.text, c.text) || !!c.repair), items };
  });
  const missing = [...new Set(citations.flatMap(c => c.items.filter(i => "missing" in i).map(i => i.key ?? i.id!)))];
  if (input.service === "overleaf") {
    const cited = keys.filter(k => byKey.get(k) && sources.has(byKey.get(k)!));
    const have = new Set(input.bibliography.map(e => e.toLowerCase()));
    return { workspace, service: input.service, citations, missing, bibliography: { text: bibtex ?? "", entries: cited }, changes: { citations: 0, bibliography: cited.filter(k => !have.has(k.toLowerCase())).length } };
  }
  const entries = (rendered?.bibliography?.entries ?? []).map(e => e.text);
  return {
    workspace, service: input.service, citations, missing, style: rendered?.style, noteStyle: rendered?.noteStyle === true,
    bibliography: { text: rendered?.bibliography?.text ?? "", html: rendered?.bibliography?.html ?? "", entries },
    changes: { citations: citations.filter(c => c.changed).length, bibliography: input.bibliography.length ? difference(input.bibliography, entries) : entries.length },
  };
}
