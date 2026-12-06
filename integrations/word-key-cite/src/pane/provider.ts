// Key's citation provider for Word: what Key's own documents use (plugins/org.key.office/ui/
// integration.ts, citationProvider), through the local API instead of the window's bridge. The
// finder is Key's, opened in Key over Word (office.citation.pick); formatting, links, styles and
// reference checks are the library's actions, so a citation reads the same in Key and in Word.
import type { CitationProvider, CitedWork } from "@key/office-kit/host/integration";
import { citeHref, parseCiteHref } from "@key/office-kit/citations/model";
import type { KeyApi } from "./key-api";

type Source = { id: string; title?: string; creators?: { family?: string; given?: string; literal?: string; name?: string }[]; year?: number | string; containerTitle?: string; itemType?: string; doi?: string; abstract?: string };
type StyleList = { styles: { id: string; title: string; class: "in-text" | "note" }[]; locales?: { code: string; name: string }[]; style?: string };

const isDocWork = (id: string) => id.startsWith("doc:");
/** "Doe", "Doe & Lee", "Doe et al." */
export function shortCreators(creators: Source["creators"] = []): string {
  const names = creators.map((c) => c.family || c.literal || c.name || c.given || "").filter(Boolean);
  if (names.length > 2) return `${names[0]} et al.`;
  return names.join(" & ");
}
export function workOf(s: Source): CitedWork {
  return {
    id: s.id,
    title: s.title || "Untitled",
    authors: shortCreators(s.creators),
    ...(s.year ? { year: String(s.year) } : {}),
    ...(s.containerTitle ? { container: s.containerTitle } : {}),
    ...(s.itemType ? { type: s.itemType } : {}),
    ...(s.doi ? { doi: s.doi } : {}),
    flag: null,
  };
}
const FLAG_OF: Record<string, CitedWork["flag"]> = { retracted: "retracted", preprint: "preprint", fields: "incomplete" };
const PICK_KEYS = ["mode", "initial", "query", "cited", "context", "styleClass", "style", "locale", "documentItems"] as const;

export function wordCitationProvider(api: KeyApi, notify: (message: string) => void): CitationProvider & { refreshStyles(): Promise<void> } {
  const workspaceId = api.workspaceId;
  let styles: Promise<StyleList> | null = null;
  let current: StyleList | null = null;
  const styleList = () => (styles ??= api.run<StyleList>("library.cite.styles", { workspaceId }).then((l) => (current = l)).catch((e) => ((styles = null), Promise.reject(e))));
  const described = new Map<string, CitedWork>();

  return {
    refreshStyles: async () => {
      styles = null;
      await styleList();
    },
    // Key's finder, in Key, in front of Word: several works at once, each with its locator.
    pick: async (options) => {
      const params: Record<string, unknown> = { workspaceId };
      for (const k of PICK_KEYS) if (options[k] !== undefined) params[k] = options[k];
      // The controller takes a failure as "cancelled": say why here.
      const { items } = await api.run<{ items: ReturnType<typeof parseCiteHref> }>("office.citation.pick", params).catch((e) => {
        notify(`Key’s citation finder: ${String((e as Error)?.message ?? e)}`);
        throw e;
      });
      return items ?? null;
    },
    describe: async (ids) => {
      const wanted = [...new Set(ids.filter((id) => id && !isDocWork(id)))];
      const missing = wanted.filter((id) => !described.has(id));
      if (missing.length) {
        const page = await api.run<{ items: Source[] }>("library.source.list", { workspaceId, ids: missing, scope: "all", limit: missing.length, offset: 0 });
        const works = new Map(page.items.map((s) => [s.id, workOf(s)]));
        if (works.size) {
          const { issues = [] } = await api
            .run<{ issues?: { sourceId?: string; kind: string }[] }>("library.cite.check", { workspaceId, citations: [...works.keys()].map((id) => ({ items: [{ id }] })) })
            .catch(() => ({ issues: [] }));
          for (const issue of issues) {
            const work = issue.sourceId ? works.get(issue.sourceId) : undefined;
            if (work && FLAG_OF[issue.kind] && !work.flag) work.flag = FLAG_OF[issue.kind];
          }
        }
        works.forEach((w, id) => described.set(id, w));
      }
      return wanted.flatMap((id) => described.get(id) ?? []);
    },
    suggest: async (query) => {
      const found = await api.run<{ hits?: { sourceId: string; title?: string; source?: Source }[] }>("library.source.search", { workspaceId, text: query, limit: 8 });
      return (found.hits ?? []).map((h) => {
        const s = h.source ?? ({ id: h.sourceId, title: h.title } as Source);
        return { id: h.sourceId, title: s.title || h.title || "Untitled", detail: [shortCreators(s.creators), s.year].filter(Boolean).join(" · ") };
      });
    },
    format: async (citations, options) => {
      const out = await api.run<any>("library.cite.render", {
        workspaceId,
        links: true,
        citations: citations.map((c) => ({ items: c.items, ...(c.noteIndex > 0 ? { noteNumber: c.noteIndex } : {}), ...(c.group ? { group: c.group } : {}) })),
        bibliography: options.bibliography,
        style: options.style || undefined,
        locale: options.locale || undefined,
        ...(options.items?.length ? { cslItems: options.items } : {}),
      });
      return {
        citations: (out.citations ?? []).map((c: any, i: number) => ({ text: c.text, html: c.html, ...(out.hrefs?.[i] ? { href: out.hrefs[i] } : {}), ...(c.pieces?.length ? { pieces: c.pieces, group: c.group } : {}) })),
        bibliography: out.bibliography && { entries: out.bibliography.entries.map((e: any) => ({ id: e.id, html: e.html, text: e.text })), hangingIndent: out.bibliography.hangingIndent },
        missing: out.missing,
      };
    },
    href: async (items, cslItems) => (await api.run<string[]>("library.cite.links", { workspaceId, citations: [{ items }], ...(cslItems?.length ? { cslItems } : {}) }))[0] ?? citeHref(items),
    parse: parseCiteHref,
    cslJson: async (ids) => {
      const library = ids.filter((id) => !isDocWork(id));
      return library.length ? api.run<unknown[]>("library.cite.items", { workspaceId, ids: library }) : [];
    },
    styles: async () => (await styleList()).styles.map((s) => ({ id: s.id, title: s.title, class: s.class })),
    defaultStyle: () => current?.style ?? "",
    locales: async () => (await styleList()).locales ?? [],
    // At the cited place, in Key (key:// links open there).
    open: (item) => {
      if (isDocWork(item.id)) return notify("This work is only in the document, not in your Key library.");
      void api.run("office.citation.open", { href: citeHref([item]) }).catch((e) => notify(String((e as Error)?.message ?? e)));
    },
    check: async (ids) => {
      ids = ids.filter((id) => !isDocWork(id));
      if (!ids.length) return [];
      const { issues = [] } = await api.run<{ issues?: { sourceId?: string; severity: "info" | "warning" | "error"; message: string }[] }>("library.cite.check", {
        workspaceId,
        citations: ids.map((id) => ({ items: [{ id }] })),
        style: current?.style || undefined,
      });
      return issues.filter((i) => i.sourceId).map((i) => ({ id: i.sourceId!, severity: i.severity, message: i.message }));
    },
    preview: async (item) => {
      if (isDocWork(item.id)) return null;
      const s = await api.run<Source | null>("library.source.get", { workspaceId, id: item.id }).catch(() => null);
      if (!s) return null;
      return { title: s.title || "Untitled", authors: shortCreators(s.creators), year: s.year ? String(s.year) : undefined, journal: s.containerTitle || undefined, abstract: s.abstract || undefined };
    },
  };
}
