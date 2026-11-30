// The database specimen's small library: sources, people, a journal, tags, a collection and
// notes, answering the search (`store_find`), item views, bulk adds and auto-add rules as
// the host does, so the link picker, item view and add sheet can be looked at headless.
import type { DatabaseRef, ResolvedDatabaseRef } from "./database-client";

type Item = ResolvedDatabaseRef & { byline?: string; facts?: { label: string; text?: string; refs?: DatabaseRef[] }[] };
const source = (id: string, title: string, byline: string, journal: string, year: number, tags: string[], people: string[]): Item => ({
  kind: "source", id, title, exists: true, detail: "pdf", byline,
  facts: [
    { label: "Type", text: "journal article" },
    { label: "Authors", refs: people.map(p => ({ kind: "person", id: p })) },
    { label: "Year", text: String(year) },
    { label: "Journal", refs: [{ kind: "venue", id: journal }] },
    { label: "Tags", refs: tags.map(t => ({ kind: "tag", id: t })) },
    { label: "Collections", refs: [{ kind: "collection", id: "thesis" }] },
    { label: "DOI", text: `10.1016/S0140-6736(${year})0${id.slice(-1)}` },
  ],
});
export const libraryItems: Item[] = [
  source("s1", "Malaria transmission dynamics in the Sahel", "Okafor, Diallo · 2021", "lancet", 2021, ["malaria", "epidemiology"], ["p1", "p2"]),
  source("s2", "Seasonal malaria chemoprevention at scale", "Diallo et al. · 2022", "lancet", 2022, ["malaria"], ["p2"]),
  source("s3", "Bed net durability under field conditions", "Mensah · 2019", "nature", 2019, ["malaria", "vector control"], ["p3"]),
  source("s4", "Dengue outbreaks and urban water storage", "Okafor · 2020", "nature", 2020, ["dengue"], ["p1"]),
  { kind: "person", id: "p1", title: "Ada Okafor", exists: true, detail: "person", facts: [{ label: "In your library", text: "2 sources" }] },
  { kind: "person", id: "p2", title: "Moussa Diallo", exists: true, detail: "person", facts: [{ label: "In your library", text: "2 sources" }] },
  { kind: "person", id: "p3", title: "Kwame Mensah", exists: true, detail: "person", facts: [{ label: "In your library", text: "1 source" }] },
  { kind: "venue", id: "lancet", title: "The Lancet", exists: true, detail: "journal", facts: [{ label: "In your library", text: "2 sources" }] },
  { kind: "venue", id: "nature", title: "Nature", exists: true, detail: "journal", facts: [{ label: "In your library", text: "2 sources" }] },
  { kind: "tag", id: "malaria", title: "malaria", exists: true, detail: "tag", byline: "3 sources", facts: [{ label: "In your library", text: "3 sources" }] },
  { kind: "tag", id: "dengue", title: "dengue", exists: true, detail: "tag", byline: "1 source" },
  { kind: "tag", id: "epidemiology", title: "epidemiology", exists: true, detail: "tag", byline: "1 source" },
  { kind: "tag", id: "vector control", title: "vector control", exists: true, detail: "tag", byline: "1 source" },
  { kind: "collection", id: "thesis", title: "Thesis chapter 2", exists: true, detail: "collection", byline: "4 sources", facts: [{ label: "In your library", text: "4 sources" }] },
  { kind: "note", id: "n1", title: "Reading notes on malaria models", exists: true, facts: [{ label: "On", refs: [{ kind: "source", id: "s1" }] }] },
  { kind: "note", id: "n2", title: "Methods comparison", exists: true },
];
export const libraryEnds: ResolvedDatabaseRef[] = libraryItems.map(({ kind, id, title, exists, detail }) => ({ kind, id, title, exists, detail }));
const kindOf = (item: DatabaseRef) => item.kind;
const find = (ref: DatabaseRef) => libraryItems.find(item => item.kind === ref.kind && item.id === ref.id);

let rules: { id: string; databaseId: string; kind: string; filters: unknown[]; label: string; createdAt: number }[] = [
  { id: "rule-1", databaseId: "specimen", kind: "source", filters: [{ field: "tag", op: "is", value: "malaria" }], label: "New sources: Tag malaria", createdAt: Date.UTC(2026, 10, 2) },
];

/** Library commands the specimen answers; undefined when it is not one of them. */
export function libraryCommand(command: string, args: Record<string, unknown>, rowEnd: (ref: DatabaseRef) => ResolvedDatabaseRef | undefined, rowFacts: (ref: DatabaseRef) => Item["facts"]): unknown {
  if (command === "store_find") {
    const text = String(args.text ?? "").trim().toLowerCase();
    const kinds = (args.kinds as string[] | null) ?? [];
    const titles = libraryItems
      .filter(item => (!kinds.length || kinds.includes(kindOf(item))) && (!text || item.title.toLowerCase().includes(text) || item.byline?.toLowerCase().includes(text)))
      .map(item => ({ kind: item.kind, id: item.id, title: item.title, detail: item.detail, byline: item.byline, sourceKind: item.kind === "source" ? "pdf" : undefined, group: "titles" }));
    return { titles, text: [], meaning: [], pending: false, semantic: false, counts: {}, all: titles.length };
  }
  if (command === "store_item_view") {
    const ref = args.item as DatabaseRef;
    const row = ref.kind === "record" && ref.anchor?.startsWith("row:");
    const item = row ? rowEnd(ref) : find(ref);
    const facts = row ? rowFacts(ref) ?? [] : find(ref)?.facts ?? [];
    const refs = facts.flatMap(fact => fact.refs ?? []);
    const end = (r: DatabaseRef) => ({ ...(find(r) ?? rowEnd(r) ?? { title: "Untitled", exists: true }), kind: r.kind, id: r.id, ...(r.anchor ? { anchor: r.anchor } : {}) });
    const backlinks = ref.kind === "source" ? [{ id: 1, from: end({ kind: "note", id: "n1" }), to: end(ref), label: null, broken: false }, { id: 2, from: { ...end({ kind: "record", id: "specimen", anchor: "row:row-2" }), title: "Research projects", anchorLabel: "Research project 003" }, to: end(ref), label: "Related", broken: false }] : [];
    const outgoing = ref.kind === "note" ? [{ id: 3, from: end(ref), to: end({ kind: "source", id: "s1" }), label: null, broken: false }] : [];
    return { item: item ? { kind: ref.kind, id: ref.id, ...(ref.anchor ? { anchor: ref.anchor } : {}), title: item.title, exists: item.exists, detail: item.detail, anchorLabel: item.anchorLabel } : null, facts: facts.map(({ label, text, refs }) => ({ label, ...(text ? { text } : {}), ...(refs ? { refs } : {}) })), resolvedRefs: refs.map(r => ({ ...(find(r) ?? { title: r.id, exists: true }), kind: r.kind, id: r.id })), outgoing, backlinks };
  }
  if (command === "store_database_add_choices") {
    const ref = args.item as DatabaseRef;
    const item = find(ref);
    const sources = libraryItems.filter(i => i.kind === "source");
    const all = libraryItems.filter(i => i.kind === ref.kind).length;
    const label = ({ source: "sources", person: "people", tag: "tags", venue: "journals", collection: "collections", note: "notes" } as Record<string, string>)[ref.kind] ?? "items";
    const subsets = ref.kind === "source" && item ? [
      { id: "venue", label: `From ${find({ kind: "venue", id: String(item.facts![3].refs![0].id) })?.title}`, kind: "source", filters: [{ field: "venue", op: "is", value: item.facts![3].refs![0].id, label: find({ kind: "venue", id: String(item.facts![3].refs![0].id) })?.title, scope: "Journal" }], count: 2 },
      ...item.facts![1].refs!.map(p => ({ id: "person", label: `By ${find(p)?.title}`, kind: "source", filters: [{ field: "person", op: "is", value: p.id, label: find(p)?.title, scope: "Author" }], count: 2 })),
      ...item.facts![4].refs!.map(t => ({ id: "tag", label: `Tagged ${t.id}`, kind: "source", filters: [{ field: "tag", op: "is", value: t.id, label: t.id, scope: "Tag" }], count: sources.filter(s => s.facts![4].refs!.some(x => x.id === t.id)).length })),
      { id: "collection", label: "In Thesis chapter 2", kind: "source", filters: [{ field: "collection", op: "is", value: "thesis", label: "Thesis chapter 2", scope: "Collection" }], count: 4 },
      { id: "year", label: `From ${item.facts![2].text}`, kind: "source", filters: [{ field: "year", op: "is", value: item.facts![2].text, label: item.facts![2].text, scope: "Year" }], count: 1 },
    ] : [];
    return { kind: ref.kind, kindLabel: label, all: { id: "all", label: `All ${label}`, kind: ref.kind, filters: [], count: all }, subsets, present: false };
  }
  if (command === "store_database_add_matching") {
    const rule = args.keepAdding ? { id: `rule-${rules.length + 1}`, databaseId: String(args.databaseId), kind: String(args.kind), filters: (args.filters as unknown[]) ?? [], label: String(args.keepAdding), createdAt: Date.now() } : null;
    if (rule) rules = [...rules, rule];
    return { matched: 2, added: ["added-1", "added-2"], revision: 99, entry: null, rule };
  }
  if (command === "store_database_auto_add_rules") return rules.filter(rule => rule.databaseId === args.databaseId);
  if (command === "store_database_remove_auto_add") { const before = rules.length; rules = rules.filter(rule => rule.id !== args.ruleId); return before !== rules.length; }
  if (command === "store_suggest") return [];
  if (command === "store_parse_query") return [];
  if (command === "store_filter_fields") return [];
  return undefined;
}
