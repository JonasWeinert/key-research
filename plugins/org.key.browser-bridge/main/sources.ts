import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Clip, ExtensionApi, PickInput } from "./extension-api";
import { documentState } from "./document";
type Invoke = <T>(command: string, args: Record<string, unknown>, workspaceId: string) => Promise<T>;
/** A typed catalogue action (key-actions); params name their workspace explicitly. */
export type RunAction = <T>(name: string, params: Record<string, unknown>) => Promise<T>;
type Source = { id: string; kind?: string; title?: string; filePath?: string; fileHash?: string };
/** A refusal the extension explains in its own words (`code`), not as a bare failure. */
export class BridgeRefusal extends Error {
  constructor(message: string, readonly code: string) { super(message); this.name = "BridgeRefusal"; }
}
/** Whether a typed action was refused because its plugin is turned off (ActionRunError). */
const pluginOff = (error: unknown) => (error as { failure?: { code?: string } } | null)?.failure?.code === "plugin_disabled";
/** One reading of a search query (key-store smart_query.rs `Detection`). */
type Detection = { id: string; filters: Record<string, unknown>[]; rest: string; explain?: string };
/** The filters typed out in a query (only those: the other readings are offers, never applied),
 * as the store's list filters, with what they do in words. */
export function typedFilters(detections: Detection[]) {
  const first = detections[0];
  if (!first?.explain || !first.filters?.length) return undefined;
  const store = (f: Record<string, unknown>): Record<string, unknown> => {
    const { field, op, value, key, negate, any, valueType } = f;
    return { field, value, ...(op ? { op } : {}), ...(key ? { key } : {}), ...(negate ? { negate: true } : {}), ...(Array.isArray(any) && any.length ? { any: any.map(a => store(a as Record<string, unknown>)) } : {}), ...(valueType ? { valueType } : {}) };
  };
  return { filters: first.filters.map(store), rest: first.rest ?? "", explain: first.explain };
}
/** Rust owns extraction, matching, merging, formatting and links. Main owns file plumbing. */
export function browserExtensionApi(o: {
  invoke: Invoke; action: RunAction; workspace(requested?: string): { id: string; name: string };
  changed(): void;
  workspaces?(): { id: string; name: string }[];
  /** The reading list (org.key.reading's main seam `org.key.reading.list`), none while it is off. */
  readingList?(): { add(workspaceId: string, ids: string[]): Promise<void> } | undefined;
  /** The active plugin theme's colours (main/themes.ts). */
  theme?(): Promise<{ id: string; colors: Partial<Record<"light" | "dark", Record<string, string>>> } | undefined>;
}): ExtensionApi {
  async function selection(source: Source, clip: Clip, workspaceId: string) {
    if (clip.kind !== "selection") return;
    if (source.kind !== "web" || !source.fileHash) throw Error("The page was saved beside an existing source file; its web highlight could not be attached");
    const anchor = clip.anchor as { selectors: { exact: string }[] }, now = new Date().toISOString();
    await o.invoke("library_apply_annotations", { hash: source.fileHash, upserts: [{ id: randomUUID(), documentId: source.id, text: anchor.selectors[0].exact, color: "orange", anchor, createdAt: now, updatedAt: now }], deleted: [] }, workspaceId);
  }
  /** A citation's works for the finder to edit: its Key works, or its keys' works. A key no
   *  library work has stops the edit, so no work is dropped from the citation unseen. */
  async function citedWorks(workspaceId: string, at: NonNullable<PickInput["at"]>) {
    if (at.items?.length) return at.items;
    const keys = at.keys ?? [];
    const ids = keys.length ? await o.action<(string | null)[]>("library.citationKey.sources", { workspaceId, keys }) : [];
    const missing = keys.filter((_, i) => !ids[i]);
    if (missing.length) throw Error(`This library has no work with the key${missing.length === 1 ? "" : "s"} ${missing.join(", ")}. Add ${missing.length === 1 ? "it" : "them"} to the library, then try again.`);
    return ids.map((id) => ({ id: id! }));
  }
  return {
    async save(clip) {
      const workspace = o.workspace(clip.workspaceId), dir = await mkdtemp(join(tmpdir(), "key-browser-save-"));
      try {
        const htmlPath = join(dir, "Captured.html"); await writeFile(htmlPath, clip.html, "utf8");
        // The reading list is the library's "To read" (org.key.reading). While it is off the page
        // is saved to the library only, and the answer says it is not on the reading list.
        const { readingList: wanted, ...draft } = clip.draft;
        const list = wanted ? o.readingList?.() : undefined;
        const readingList = !!list;
        const result = await o.action<{ id: string; source?: Source }>("library.web.save", { workspaceId: workspace.id, htmlPath, url: clip.url, kind: clip.kind, draft, icons: clip.icons ?? [] });
        if (!result.id) throw Error("Key did not return a saved source");
        if (list) await list.add(workspace.id, [result.id]);
        const source = result.source ?? await o.action<Source>("library.source.get", { workspaceId: workspace.id, id: result.id });
        await selection(source, clip, workspace.id);
        o.changed(); return { ...result, workspace, ...(readingList ? { readingList: true } : {}) };
      } finally { await rm(dir, { recursive: true, force: true }); }
    },
    async targets(workspaceId) {
      const workspace = o.workspace(workspaceId);
      const collections = await o.action<{ id: string; name: string; parentId: string | null }[]>("library.collection.list", { workspaceId: workspace.id });
      return { workspace, workspaces: (o.workspaces?.() ?? [workspace]).map(({ id, name }) => ({ id, name })), collections };
    },
    async preview(clip) {
      const workspace = o.workspace(clip.workspaceId), dir = await mkdtemp(join(tmpdir(), "key-browser-preview-"));
      try {
        const htmlPath = join(dir, "Captured.html");
        await writeFile(htmlPath, clip.html, "utf8");
        const preview = await o.action<Record<string, unknown>>("library.web.preview", { workspaceId: workspace.id, htmlPath, url: clip.url, kind: clip.kind, title: clip.title, enrich: clip.enrich, icons: clip.icons ?? [] });
        return { ...preview, workspace };
      } finally { await rm(dir, { recursive: true, force: true }); }
    },
    async info() {
      let workspace;
      const theme = await o.theme?.().catch(() => undefined);
      // Whether the reading list is on: the add-on offers "Reading list" only then.
      const readingList = !!o.readingList?.();
      try { workspace = o.workspace(); } catch { return { canClip: false, canCite: false, readingList, ...(theme ? { theme } : {}) }; }
      const [canClip, canCite] = await Promise.all([
        o.invoke("store_web_meta_extract", { html: "", url: "https://example.invalid/" }, workspace.id).then(() => true, () => false),
        // Citations' typed actions, refused by the kernel while Citations is off.
        o.action("library.cite.links", { workspaceId: workspace.id, citations: [] }).then(() => true, () => false),
      ]);
      return { workspace, canClip, canCite, readingList, ...(theme ? { theme } : {}) };
    },
    async clip(clip) {
      const w = o.workspace(clip.workspaceId);
      const dir = await mkdtemp(join(tmpdir(), "key-browser-clip-"));
      try {
        let source: Source;
        if (["page", "selection"].includes(clip.kind)) {
          const htmlPath = join(dir, "Live.html");
          await writeFile(htmlPath, clip.html, "utf8");
          source = await o.invoke<Source>("store_web_clip_import", { htmlPath, url: clip.url }, w.id);
          await selection(source, clip, w.id);
        } else {
          if (clip.kind === "pdf") throw Error("Save PDFs through the browser PDF upload path");
          source = await o.invoke<Source>("store_source_import_url", { url: clip.url, title: clip.kind === "link" ? clip.url : clip.title }, w.id);
        }
        if (!source?.id) throw Error("Key did not return a saved source");
        o.changed();
        return { id: source.id, title: source.title || clip.title };
      } finally { await rm(dir, { recursive: true, force: true }); }
    },
    async pdf(path, url, workspaceId, sourceId) {
      if (sourceId) {
        const w = o.workspace(workspaceId);
        await o.action("library.source.addFullText", { workspaceId: w.id, id: sourceId, path, primary: false });
        const source = await o.action<Source>("library.source.get", { workspaceId: w.id, id: sourceId });
        o.changed(); return { id: sourceId, title: source.title || "Article PDF" };
      }
      const w = o.workspace(workspaceId);
      const imported = await o.invoke<{ id: string }[]>("store_import_files", { paths: [path] }, w.id);
      if (!imported[0]?.id) throw Error("Key did not import the PDF");
      const source = await o.invoke<Source>("store_source", { id: imported[0].id }, w.id);
      // The PDF importer and metadata worker own identification; this URL is capture provenance.
      await o.invoke("source_ingest", { candidate: { url }, match: source.id, origin: { kind: "browser", label: "Browser PDF", url }, target: { to: "library" } }, w.id);
      o.changed();
      return { id: source.id, title: source.title || "Article PDF" };
    },
    async fullText(input) {
      const w = o.workspace(input.workspaceId);
      const dir = input.html === undefined ? undefined : await mkdtemp(join(tmpdir(), "key-browser-full-text-"));
      try {
        let htmlPath: string | undefined;
        if (dir && input.html !== undefined) { htmlPath = join(dir, "Page.html"); await writeFile(htmlPath, input.html, "utf8"); }
        const result = await o.action<Record<string, unknown>>("library.web.attachFullText", { workspaceId: w.id, id: input.sourceId, kind: input.kind, url: input.url,
          ...(input.kind === "pdf" ? { path: input.path } : htmlPath ? { htmlPath } : {}), ...(input.reason ? { reason: input.reason } : {}) });
        o.changed();
        const capture = result.capture as Record<string, unknown> | undefined;
        return { id: input.sourceId, kind: input.kind, mode: capture?.mode ?? null, url: input.url, ...(input.reason ? { reason: input.reason } : {}) };
      } finally { if (dir) await rm(dir, { recursive: true, force: true }); }
    },
    async transcript(input) {
      const w = o.workspace(input.workspaceId);
      const { sourceId, workspaceId: _w, ...rest } = input;
      // Transcripts are Media's (org.key.media): while it is off the video is saved and the
      // extension says why its transcript was not.
      const result = await o.action<{ cues: number; transcript?: Record<string, unknown> }>("library.media.attachTranscript", { workspaceId: w.id, id: sourceId, ...rest })
        .catch((error: unknown) => { throw pluginOff(error) ? new BridgeRefusal("Media is turned off in Key", "media_off") : error; });
      o.changed();
      return { id: sourceId, cues: result.cues, language: input.language ?? null, label: input.label ?? null, autoGenerated: input.autoGenerated === true, provider: input.provider };
    },
    // The app's own search (library.find): titles and details, authors, identifiers and cite
    // keys, passages in the full texts and notes, and by meaning, ranked and merged as the
    // search window and the cite finder show them. A text match keeps its passage as context.
    // Filters typed out as in the library's search field ("tag:thesis year:2015..2020 malaria",
    // "-has:pdf", "rating>3") are read by the store's own parser (`store_parse_query`,
    // key-store field_query.rs) and applied; the rest of the query is searched as text.
    async search(query, workspaceId) {
      const w = o.workspace(workspaceId);
      const typed = query.trim().length >= 3 ? typedFilters(await o.invoke<Detection[]>("store_parse_query", { text: query.trim(), kinds: false }, w.id).catch(() => [])) : undefined;
      const filters = typed?.filters ?? [], text = typed ? typed.rest.trim() : query.trim();
      const narrowed = typed ? { filters: typed.explain } : {};
      if (!text) {
        const page = await o.action<{ items: Source[] }>("library.source.list", { workspaceId: w.id, limit: 30, offset: 0, sort: "added", descending: true, ...(filters.length ? { filters } : {}) });
        return { workspace: w, items: page.items, ...narrowed };
      }
      type Found = { id: string; snippet?: string | null; byline?: string | null };
      const found = await o.action<{ titles: Found[]; text: Found[]; meaning: Found[] }>("library.find", { workspaceId: w.id, text, kinds: ["source"], limit: 30, ...(filters.length ? { filters } : {}) });
      const hits = new Map<string, Found & { via: string }>();
      for (const [via, list] of [["title", found.titles], ["text", found.text], ["meaning", found.meaning]] as const) for (const hit of list ?? []) if (!hits.has(hit.id)) hits.set(hit.id, { ...hit, via });
      const ids = [...hits.keys()].slice(0, 30);
      if (!ids.length) return { workspace: w, items: [], ...narrowed };
      const page = await o.action<{ items: Source[] }>("library.source.list", { workspaceId: w.id, ids, limit: ids.length, offset: 0, scope: "all" });
      const byId = new Map(page.items.map(s => [s.id, s]));
      return { workspace: w, items: ids.map(id => { const source = byId.get(id); if (!source) return undefined; const hit = hits.get(id)!; return hit.via !== "title" && hit.snippet ? { ...source, match: { via: hit.via, context: String(hit.snippet).slice(0, 300) } } : source; }).filter(Boolean), ...narrowed };
    },
    // Key's citation finder over the browser, as Key Cite opens it over Word: every workspace,
    // online search, locators. The picked works come back in order with their sources' details,
    // for the panel's citation group.
    // A citation at the cursor (`at`) opens in it to edit: its works (a LaTeX or Pandoc key
    // found by the library's citation keys), and Remove citation answers `removed`.
    async pick(input) {
      const w = o.workspace(input.workspaceId);
      const initial = input.at ? await citedWorks(w.id, input.at) : undefined;
      const picked = await o.action<{ items: ({ id: string } & Record<string, unknown>)[] | null }>("office.citation.pick", { workspaceId: w.id, mode: initial ? "edit" : "insert", ...(initial ? { initial } : {}), ...(input.query && !initial ? { query: input.query } : {}) });
      const items = (picked?.items ?? null)?.filter((i) => typeof i?.id === "string" && i.id);
      if (initial && items && !items.length) return { workspace: w, items: [], removed: true };
      if (!items?.length) return { workspace: w, items: null };
      const page = await o.action<{ items: Source[] }>("library.source.list", { workspaceId: w.id, ids: items.map((i) => i.id), limit: items.length, offset: 0, scope: "all" });
      const byId = new Map(page.items.map((s) => [s.id, s]));
      return { workspace: w, items: items.map(({ id, ...options }) => ({ source: byId.get(id) ?? { id, title: "" }, options })) };
    },
    // The citation at the cursor, for the panel to show: each work's source (null when the
    // library has no work with its key) and its options, in order. Nothing is opened.
    async cited(input) {
      const w = o.workspace(input.workspaceId), at = input.at;
      if (!at) return { workspace: w, works: [] };
      const keys = at.keys ?? [];
      const ids = at.items?.length ? at.items.map((i) => i.id) : keys.length ? await o.action<(string | null)[]>("library.citationKey.sources", { workspaceId: w.id, keys }) : [];
      const wanted = [...new Set(ids.filter((id): id is string => !!id))];
      const page = wanted.length ? await o.action<{ items: Source[] }>("library.source.list", { workspaceId: w.id, ids: wanted, limit: wanted.length, offset: 0, scope: "all" }) : { items: [] };
      const byId = new Map(page.items.map((s) => [s.id, s]));
      return { workspace: w, works: ids.map((id, i) => {
        const { id: _id, ...options } = at.items?.[i] ?? { id: "" };
        return { source: (id && byId.get(id)) || null, ...(keys[i] ? { key: keys[i] } : {}), options };
      }) };
    },
    /** The library works with these citation keys, in order (null: none has the key). */
    async keySources(keys: string[], workspaceId?: string) {
      const w = o.workspace(workspaceId);
      return keys.length ? o.action<(string | null)[]>("library.citationKey.sources", { workspaceId: w.id, keys }) : [];
    },
    async bibliography(existing, incoming, workspaceId) {
      const workspace = o.workspace(workspaceId), directory = await mkdtemp(join(tmpdir(), "key-browser-bib-"));
      try {
        const existingPath = join(directory, "existing.bib"), incomingPath = join(directory, "incoming.bib");
        await Promise.all([writeFile(existingPath, existing, "utf8"), writeFile(incomingPath, incoming, "utf8")]);
        return await o.action<{ text: string }>("library.bibliography.upsert", { workspaceId: workspace.id, existingPath, incomingPath });
      } finally { await rm(directory, { recursive: true, force: true }); }
    },
    // A document's citations missing from the library, added from the document's own .bib
    // file: only the entries with those keys, the keys kept (so the citations resolve), one
    // import the library can undo. An entry already in the library fills its empty fields.
    async importBibliography(input) {
      const w = o.workspace(input.workspaceId);
      const report = await o.action<{ id?: string; total: number; added: number; merged: number; skipped: number; createdIds?: string[] }>("library.bibliography.import",
        { workspaceId: w.id, text: input.text, fileName: input.fileName ?? "references.bib", options: { keys: input.keys, duplicates: "merge" } });
      o.changed();
      return { workspace: w, total: report.total, added: report.added, merged: report.merged, skipped: report.skipped, ids: report.createdIds ?? [], ...(report.id ? { importId: report.id } : {}),
        // Keys the .bib file has no entry for: the panel offers to find those in Cite.
        notInFile: report.total < input.keys.length ? input.keys.length - report.total : 0 };
    },
    // A bot-check page whose address names a DOI: the work is looked up and added by its DOI
    // (the library's add-by-identifier), never by solving the check.
    async addDoi(input) {
      const w = o.workspace(input.workspaceId);
      type Outcome = { status: string; sourceId?: string; title?: string; message?: string };
      const [outcome] = await o.invoke<Outcome[]>("web_add_identifiers", { text: input.doi, collectionId: input.collectionId ?? null, findPdf: false }, w.id);
      if (!outcome?.sourceId || !["added", "exists"].includes(outcome.status)) throw Error(outcome?.message || `Key found no work for the DOI ${input.doi}`);
      if (input.tags?.length) await o.action("library.source.tag", { workspaceId: w.id, ids: [outcome.sourceId], add: input.tags });
      o.changed();
      return { id: outcome.sourceId, title: outcome.title || input.doi, workspace: w, doi: input.doi, ...(outcome.status === "exists" ? { existed: true } : {}) };
    },
    document: (input) => documentState(o.action, o.workspace(input.workspaceId), input),
    async styles(workspaceId) {
      const workspace = o.workspace(workspaceId);
      const result = await o.action<Record<string, unknown>>("library.cite.styles", { workspaceId: workspace.id });
      return { workspace, styles: result.styles, locales: result.locales, style: result.style, locale: result.locale, data: result.data };
    },
    async cite(ids, workspaceId, options) {
      const w = o.workspace(workspaceId);
      const citations = [{ items: options?.items ?? ids.map(id => ({ id })) }];
      // Citations' typed actions (org.key.citations), decided by the kernel: refused while it is off.
      // One link per work, written by Key's citation module as HTML and Markdown (`written`).
      const rendered = await o.action<{ citations: { text: string; pieces?: { text: string; href?: string }[]; group?: string; written?: { html?: string; markdown?: string } }[]; bibliography?: unknown; missing: string[] }>("library.cite.render", { workspaceId: w.id, citations, bibliography: true, links: true, as: ["html", "markdown"], ...(options?.style ? { style: options.style } : {}), ...(options?.locale ? { locale: options.locale } : {}) });
      if (rendered.missing?.length) throw Error("One of these sources is no longer in the library");
      const links = await o.action<string[]>("library.cite.links", { workspaceId: w.id, citations });
      if (!links[0]) throw Error("Key did not return a citation link");
      const bibtex = await o.action<string>("library.bibliography.copy", { workspaceId: w.id, ids, format: "bibtex" });
      const keys = await Promise.all(ids.map(id => o.action<{ key: string | null }>("library.citationKey.get", { workspaceId: w.id, id }).then(value => value.key)));
      const first = rendered.citations[0], pieces = first?.pieces?.length && first.written?.html && first.written?.markdown ? first.pieces : undefined;
      const href = pieces?.find(p => p.href)?.href ?? links[0];
      return { keys, bibtex, workspace: w, text: first?.text ?? "", href, ids, items: citations[0].items, bibliography: rendered.bibliography, ...(pieces ? { pieces, group: first.group, html: first.written!.html, markdown: first.written!.markdown } : {}) };
    },
  };
}
