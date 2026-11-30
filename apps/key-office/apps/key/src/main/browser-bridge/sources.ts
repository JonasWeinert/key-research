import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionApi } from "./extension-api";
type Invoke = <T>(command: string, args: Record<string, unknown>, workspaceId: string) => Promise<T>;
type Source = { id: string; title?: string; filePath?: string };
/** Rust owns extraction, matching, merging, formatting and links. Main owns file plumbing. */
export function browserExtensionApi(o: {
  invoke: Invoke; workspace(requested?: string): { id: string; name: string };
  snapshot(html: string, url: string): Promise<{ html: string }>; changed(): void;
}): ExtensionApi {
  return {
    async info() {
      let workspace;
      try { workspace = o.workspace(); } catch { return { canClip: false, canCite: false }; }
      const [canClip, canCite] = await Promise.all([
        o.invoke("store_web_meta_extract", { html: "", url: "https://example.invalid/" }, workspace.id).then(() => true, () => false),
        o.invoke("store_cite_links", { citations: [], workspaceId: workspace.id }, workspace.id).then(() => true, () => false),
      ]);
      return { workspace, canClip, canCite };
    },
    async clip(clip) {
      const w = o.workspace(clip.workspaceId);
      if (!["page", "link"].includes(clip.kind)) throw Error("This clip type needs the A1 media and annotation import integration");
      const { candidate } = await o.invoke<{ candidate: Record<string, unknown> }>("store_web_meta_extract", { html: clip.kind === "link" ? "" : clip.html, url: clip.url }, w.id);
      const dir = await mkdtemp(join(tmpdir(), "key-browser-clip-"));
      try {
        let path: string | undefined;
        if (clip.kind === "page") { path = join(dir, "Page.html"); await writeFile(path, (await o.snapshot(clip.html, clip.url)).html); }
        const result = await o.invoke<{ source?: Source; sourceId?: string }>("source_ingest", { candidate, origin: { kind: "browser", label: "Browser clip", url: clip.url }, target: { to: "library" } }, w.id);
        const id = result.source?.id ?? result.sourceId;
        if (!id) throw Error("Key did not return a saved source");
        if (path && !result.source?.filePath) await o.invoke("store_attach_file", { id, path }, w.id);
        o.changed();
        return { id, title: result.source?.title || clip.title };
      } finally { await rm(dir, { recursive: true, force: true }); }
    },
    async search(query, workspaceId) {
      const w = o.workspace(workspaceId);
      if (!query.trim()) {
        const page = await o.invoke<{ items: Source[] }>("store_sources", { limit: 30, offset: 0, sort: "added", descending: true }, w.id);
        return { workspace: w, items: page.items };
      }
      const found = await o.invoke<{ titles: { id: string }[]; text: { id: string }[]; meaning: { id: string }[] }>("store_find", { text: query.trim(), kinds: ["source"], limit: 30, filters: [] }, w.id);
      const ids = [...new Set([...found.titles, ...found.text, ...found.meaning].map(s => s.id))].slice(0, 30);
      if (!ids.length) return { workspace: w, items: [] };
      const page = await o.invoke<{ items: Source[] }>("store_sources", { ids, limit: ids.length, offset: 0 }, w.id);
      const byId = new Map(page.items.map(s => [s.id, s]));
      return { workspace: w, items: ids.map(id => byId.get(id)).filter(Boolean) };
    },
    async cite(ids, workspaceId) {
      const w = o.workspace(workspaceId);
      const citations = [{ items: ids.map(id => ({ id })) }];
      const rendered = await o.invoke<{ citations: { text: string }[]; bibliography?: unknown; missing: string[] }>("store_cite_render", { citations, bibliography: true }, w.id);
      if (rendered.missing?.length) throw Error("One of these sources is no longer in the library");
      const links = await o.invoke<string[]>("store_cite_links", { citations, workspaceId: w.id }, w.id);
      if (!links[0]) throw Error("Key did not return a citation link");
      const keys = await Promise.all(ids.map(id => o.invoke<{ key: string | null }>("store_citation_key", { id }, w.id).then(value => value.key)));
      const bibtex = await o.invoke<string>("store_biblio_copy", { ids, format: "bibtex" }, w.id);
      return { keys, bibtex, workspace: w, text: rendered.citations[0]?.text ?? "", href: links[0], ids, bibliography: rendered.bibliography };
    },
  };
}
