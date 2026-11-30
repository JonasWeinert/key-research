import type { DocumentInput, DocumentItem } from "./extension-api";
type Invoke = <T>(command: string, args: Record<string, unknown>, workspaceId: string) => Promise<T>;
type Source = { id: string; title?: string; creators?: { family?: string; given?: string; literal?: string }[]; year?: number | null };
type Rendered = { citations: { text: string }[]; bibliography?: { entries: { id: string; text: string }[]; text: string; html: string }; missing: string[]; hrefs?: string[]; style?: unknown; noteStyle?: boolean };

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
export async function documentState(invoke: Invoke, workspace: { id: string; name: string }, input: DocumentInput) {
  const keys = [...new Set(input.citations.flatMap(c => c.items.filter(i => !i.id && i.key).map(i => i.key!)))];
  const found = keys.length ? await invoke<(string | null)[]>("store_citation_key_sources", { keys }, workspace.id) : [];
  const byKey = new Map(keys.map((key, i) => [key, found[i] ?? undefined]));
  const resolve = (item: DocumentItem) => item.id ?? (item.key ? byKey.get(item.key) : undefined);
  const ids = [...new Set(input.citations.flatMap(c => c.items.map(resolve)).filter((id): id is string => !!id))];
  const page = ids.length ? await invoke<{ items: Source[] }>("store_sources", { ids, limit: ids.length, offset: 0 }, workspace.id) : { items: [] };
  const sources = new Map(page.items.map(s => [s.id, s]));
  const option = ({ id: _id, key: _key, ...rest }: DocumentItem) => rest;
  // Citations whose sources Key holds; the rest are shown as missing and left alone.
  const renderable = input.citations.map(c => c.items.map(i => ({ item: i, id: resolve(i) })).filter(x => x.id && sources.has(x.id)));
  const style = { ...(input.style ? { style: input.style } : {}), ...(input.locale ? { locale: input.locale } : {}) };
  let rendered: Rendered | undefined, bibtex: string | undefined;
  if (input.service === "overleaf") {
    if (ids.length) bibtex = await invoke<string>("store_biblio_copy", { ids: ids.filter(id => sources.has(id)), format: "bibtex" }, workspace.id);
  } else {
    const citations = renderable.filter(r => r.length).map(r => ({ items: r.map(x => ({ id: x.id!, ...option(x.item) })) }));
    rendered = await invoke<Rendered>("store_cite_render", { citations, bibliography: true, workspaceId: workspace.id, ...style }, workspace.id);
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
    return { id: c.id, text: out?.text ?? c.text, ...(href ? { href } : {}), changed: !!out && !same(out.text, c.text), items };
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
