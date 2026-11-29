// A stand-in for Key's CitationProvider in the dev harness and tests: a handful of works, three
// styles (author-date, numeric, note) and a reference checker with one retracted paper. Key's
// real provider formats with key-cite (hayagriva/CSL); this one only has to behave alike.
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import type { CiteItemRef } from "../engine/protocol";
import type { CitationFormatResult, CitationProvider, LibraryMatch } from "../host/integration";
import { citeHref, cslId, parseCiteHref, workIdentity } from "./model";
import { CitationPicker } from "./ui/CitationPicker";

interface Work {
  id: string;
  type: string;
  title: string;
  author: { family: string; given: string }[];
  issued: { "date-parts": number[][] };
  "container-title"?: string;
  abstract?: string;
  retracted?: boolean;
  DOI?: string;
  /** Where a synced manager keeps it (Zotero item URIs). */
  uris?: string[];
}

export const DEV_WORKS: Work[] = [
  { id: "narang2021", type: "article-journal", title: "Do Transformer Modifications Transfer Across Implementations and Applications?", author: [{ family: "Narang", given: "Sharan" }, { family: "Chung", given: "Hyung Won" }, { family: "Tay", given: "Yi" }], issued: { "date-parts": [[2021]] }, "container-title": "EMNLP", abstract: "The research community has proposed copious modifications to the Transformer architecture since it was introduced over three years ago…" },
  { id: "vaswani2017", type: "paper-conference", title: "Attention Is All You Need", author: [{ family: "Vaswani", given: "Ashish" }, { family: "Shazeer", given: "Noam" }], issued: { "date-parts": [[2017]] }, "container-title": "NeurIPS", abstract: "The dominant sequence transduction models are based on complex recurrent or convolutional neural networks…" },
  { id: "palma2022", type: "article-journal", title: "Reading at Scale", author: [{ family: "Palma", given: "Ana" }, { family: "Okafor", given: "Chidi" }, { family: "Lind", given: "Erik" }], issued: { "date-parts": [[2022]] }, "container-title": "Journal of Documentation" },
  { id: "doe2020", type: "book", title: "Notes on Method", author: [{ family: "Doe", given: "Jane" }], issued: { "date-parts": [[2020]] } },
  { id: "smith2019", type: "article-journal", title: "A Result That Did Not Hold", author: [{ family: "Smith", given: "Ray" }], issued: { "date-parts": [[2019]] }, "container-title": "Science", retracted: true },
];

const STYLES = [
  { id: "apa", title: "APA 7th edition", class: "in-text" as const },
  { id: "ieee", title: "IEEE", class: "in-text" as const },
  { id: "chicago-note", title: "Chicago (notes)", class: "note" as const },
];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Any CSL-JSON as a Work this provider can format (literal names, missing dates). */
const asWork = (x: unknown): Work => {
  const csl = x as Omit<Partial<Work>, "author"> & { author?: { family?: string; given?: string; literal?: string }[] };
  return {
    ...(csl as Work),
    title: String(csl.title ?? "Untitled"),
    author: (csl.author ?? []).map((a) => {
      const [lf, lg] = (a.literal ?? "").split(/,\s*/);
      return { family: a.family ?? lf ?? "", given: a.given ?? lg ?? "" };
    }),
    issued: csl.issued?.["date-parts"] ? csl.issued : { "date-parts": [[Number(/\d{4}/.exec(JSON.stringify(csl.issued ?? ""))?.[0] ?? 0)]] },
  };
};
const year = (w: Work) => String(w.issued?.["date-parts"]?.[0]?.[0] ?? "n.d.");
const authorShort = (w: Work) => (w.author.length > 2 ? `${w.author[0].family} et al.` : w.author.map((a) => a.family).join(" & ") || "Anon.");
const locatorText = (i: CiteItemRef) => (i.locator ? `${i.label && i.label !== "page" ? `${i.label} ` : "p. "}${i.locator}` : "");

/** `importEmbedded` adds works here, as Key adds them to the library. */
/** `demo` (default on): works the library doesn't have are, by a hash of who they are, sometimes
 *  made “synced from Zotero” (certain) or given a near twin (likely), so the harness shows every
 *  library state with any document. */
export function devCitationProvider(options: { works?: Work[]; delay?: number; demo?: boolean } = {}): CitationProvider & { works: Work[]; inbox: Work[]; acceptInbox(): void } {
  const works = [...(options.works ?? DEV_WORKS)];
  const inbox: Work[] = [];
  const listeners = new Set<() => void>();
  const changed = () => setTimeout(() => listeners.forEach((l) => l()));
  const demo = options.demo ?? true;
  const toWork = (csl: Partial<Work> & { id?: unknown }, id: string): Work => ({
    id,
    type: csl.type ?? "article-journal",
    title: String(csl.title ?? "Untitled"),
    author: asWork(csl).author,
    issued: asWork(csl).issued,
    "container-title": csl["container-title"],
    DOI: csl.DOI,
    uris: csl.uris,
  });
  const bucket = (key: string) => {
    let h = 0;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
    return h % 6;
  };
  const twins = new Map<string, string>();
  /** The library's answer for one work's CSL-JSON. */
  const matchOne = (item: unknown): LibraryMatch => {
    const csl = item as Partial<Work> & { id?: unknown; uri?: string };
    const doi = csl.DOI?.toLowerCase();
    const uris = [...(csl.uris ?? []), ...(csl.uri ? [csl.uri] : [])];
    const ident = workIdentity(csl);
    const byId = typeof csl.id === "string" ? find(csl.id) : undefined;
    if (byId) return { status: "certain", id: byId.id, reason: "Same Key work" };
    const byUri = uris.length ? works.find((w) => w.uris?.some((u) => uris.includes(u))) : undefined;
    if (byUri) return { status: "certain", id: byUri.id, reason: "Synced from Zotero" };
    const byDoi = doi ? works.find((w) => w.DOI?.toLowerCase() === doi) : undefined;
    if (byDoi) return { status: "certain", id: byDoi.id, reason: "Same DOI" };
    const same = ident ? works.find((w) => !twins.has(w.id) && workIdentity(w) === ident) : undefined;
    if (same) return { status: "certain", id: same.id, reason: "Same title, author and year" };
    const twin = ident ? works.find((w) => twins.get(w.id) === ident) : undefined;
    if (twin) return { status: "likely", id: twin.id, reason: "Title, author and year agree", label: `${authorShort(twin)} ${year(twin)} — ${twin.title}` };
    if (demo && ident && csl.title) {
      const b = bucket(ident);
      if (b <= 1) {
        const id = `zotero-sync-${works.length + 1}`;
        works.push({ ...toWork(csl, id), uris: uris.length ? uris : [`http://zotero.org/users/0/items/${id}`] });
        return { status: "certain", id, reason: "Synced from Zotero" };
      }
      if (b === 2) {
        const id = `near-${works.length + 1}`;
        const w = { ...toWork(csl, id), title: `${String(csl.title)} (preprint)`, DOI: undefined };
        works.push(w);
        twins.set(id, ident);
        return { status: "likely", id, reason: "Title, author and year agree", label: `${authorShort(w)} ${year(w)} — ${w.title}` };
      }
    }
    return { status: "none", reason: "Not in your library" };
  };
  const find = (id: string) => works.find((w) => w.id === id);
  const wait = () => new Promise((r) => setTimeout(r, options.delay ?? 0));
  const provider: CitationProvider & { works: Work[]; inbox: Work[]; acceptInbox(): void } = {
    works,
    async pick({ anchor, initial, query, mode, cited, context }) {
      // The harness has no Key finder: a simple stand-in (search, several works, locators…).
      const host = document.createElement("div");
      document.body.appendChild(host);
      const root = createRoot(host);
      return new Promise<CiteItemRef[] | null>((resolve) => {
        let done = false;
        const finish = (items: CiteItemRef[] | null) => {
          if (done) return;
          done = true;
          resolve(items);
          setTimeout(() => {
            root.unmount();
            host.remove();
          });
        };
        root.render(
          createElement(CitationPicker, {
            rect: anchor,
            className: "kd-cite-finder",
            initial: initial ?? [],
            initialQuery: query,
            cited,
            context,
            editing: mode === "edit",
            search: (q: string) => provider.suggest(q),
            resolve: async (id: string) => (find(id) ? { id, title: find(id)!.title } : null),
            onSubmit: (items: CiteItemRef[]) => finish(items),
            onRemove: mode === "edit" ? () => finish([]) : undefined,
            onClose: () => finish(null),
          }),
        );
      });
    },
    async describe(ids) {
      await wait();
      return ids.flatMap((id) => {
        const w = find(id);
        if (!w) return [];
        return [{ id, title: w.title, authors: w.author.length > 2 ? `${w.author[0].family} et al.` : w.author.map((a) => a.family).join(" & "), year: year(w), container: w["container-title"], type: w.type, flag: w.retracted ? ("retracted" as const) : null }];
      });
    },
    async suggest(query) {
      await wait();
      const q = query.trim().toLowerCase();
      return works
        .filter((w) => !q || `${w.title} ${w.author.map((a) => a.family).join(" ")} ${year(w)}`.toLowerCase().includes(q))
        .map((w) => ({ id: w.id, title: w.title, detail: `${authorShort(w)}, ${year(w)}${w["container-title"] ? ` · ${w["container-title"]}` : ""}` }));
    },
    async format(citations, { style = "apa", bibliography, items }): Promise<CitationFormatResult> {
      await wait();
      const lookup = (id: string): Work | undefined => {
        const x = find(id) ?? items?.find((i) => cslId(i) === id);
        return x ? asWork(x) : undefined;
      };
      const missing = new Set<string>();
      const order: string[] = [];
      for (const c of citations) for (const i of c.items) if (!order.includes(i.id) && lookup(i.id)) order.push(i.id);
      const sorted = style === "ieee" ? order : [...order].sort((a, b) => authorShort(lookup(a)!).localeCompare(authorShort(lookup(b)!)));
      let previous: string | null = null;
      const out = citations.map((c) => {
        const parts = c.items.map((i) => {
          const w = lookup(i.id);
          if (!w) {
            missing.add(i.id);
            return "?";
          }
          const loc = locatorText(i);
          if (style === "ieee") return `${order.indexOf(i.id) + 1}${loc ? `, ${loc}` : ""}`;
          if (style === "chicago-note") {
            const ibid = previous === i.id;
            return ibid ? `Ibid.${i.locator ? `, ${i.locator}` : ""}` : `${w.author.map((a) => `${a.given} ${a.family}`).join(", ")}, ${w.title} (${year(w)})${i.locator ? `, ${i.locator}` : ""}`;
          }
          const who = i.suppressAuthor ? "" : `${authorShort(w)}, `;
          return `${i.prefix ? `${i.prefix} ` : ""}${who}${year(w)}${loc ? `, ${loc}` : ""}${i.suffix ? ` ${i.suffix}` : ""}`;
        });
        previous = c.items.length === 1 ? c.items[0].id : null;
        const text = style === "ieee" ? `[${parts.join("], [")}]` : style === "chicago-note" ? `${parts.join("; ")}.` : `(${parts.join("; ")})`;
        return { text, html: esc(text) };
      });
      const result: CitationFormatResult = { citations: out, missing: [...missing] };
      if (bibliography)
        result.bibliography = {
          hangingIndent: style !== "ieee",
          entries: sorted.map((id, n) => {
            const w = lookup(id)!;
            const names = w.author.map((a) => (a.given ? `${a.family}, ${a.given[0]}.` : a.family)).join(", ");
            const venue = w["container-title"] ?? "";
            const text = style === "ieee" ? `[${n + 1}] ${names}, “${w.title},” ${venue} ${year(w)}.` : `${names} (${year(w)}). ${w.title}.${venue ? ` ${venue}.` : ""}`;
            const html = style === "ieee" ? esc(`[${n + 1}] ${names}, “${w.title},” `) + `<i>${esc(venue)}</i> ${year(w)}.` : `${esc(`${names} (${year(w)}). `)}<i>${esc(w.title)}</i>.${venue ? ` ${esc(venue)}.` : ""}`;
            return { id, text, html };
          }),
        };
      return result;
    },
    href: (items) => citeHref(items),
    parse: (href) => parseCiteHref(href),
    async cslJson(ids) {
      return ids.map(find).filter((w): w is Work => !!w).map(({ retracted: _r, ...csl }) => csl);
    },
    async styles() {
      return STYLES;
    },
    defaultStyle: () => "apa",
    async locales() {
      return [
        { code: "en-US", name: "English (US)" },
        { code: "de-DE", name: "Deutsch" },
      ];
    },
    open(item) {
      console.info("[dev citations] open source", item.id);
    },
    async check(ids) {
      await wait();
      return ids.flatMap((id): { id: string; severity: "info" | "warning" | "error"; message: string }[] => {
        const w = find(id);
        if (!w) return [{ id, severity: "warning", message: `“${id}” isn’t in your library.` }];
        if (w.retracted) return [{ id, severity: "error", message: `“${w.title}” was retracted.` }];
        if (!w["container-title"] && w.type !== "book") return [{ id, severity: "info", message: `“${w.title}” has no journal or publisher.` }];
        return [];
      });
    },
    inbox,
    /** The harness's “accept everything in the Inbox”. */
    acceptInbox() {
      works.push(...inbox.splice(0));
      changed();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async match(items) {
      await wait();
      return items.map(matchOne);
    },
    async addWorks(items, { to }) {
      await wait();
      const out = items.map((item) => {
        const m = matchOne(item);
        if (m.status === "certain" && m.id) return m.id;
        const id = `added-${works.length + inbox.length + 1}`;
        const w = toWork(item as Partial<Work>, id);
        if (to === "inbox") {
          inbox.push(w);
          return null;
        }
        works.push(w);
        return id;
      });
      changed();
      return out;
    },
    async importEmbedded(items) {
      return items.map((item) => {
        const csl = item as Partial<Work> & { DOI?: string };
        const title = csl.title?.trim();
        if (!title) return null;
        const existing = works.find((w) => w.title.toLowerCase() === title.toLowerCase());
        if (existing) return existing.id;
        const id = `imported-${works.length + 1}`;
        works.push({ ...asWork(csl), id, type: csl.type ?? "article-journal", title });
        return id;
      });
    },
    async preview(item) {
      const w = find(item.id);
      return w ? { title: w.title, authors: w.author.map((a) => `${a.given} ${a.family}`).join(", "), year: year(w), journal: w["container-title"], abstract: w.abstract } : null;
    },
  };
  return provider;
}
