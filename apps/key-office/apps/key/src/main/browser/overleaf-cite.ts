// Cite in Overleaf, in Key's own browser, as the browser extension cites there: the extension's
// own page code (its shipped scripts: the editor adapters and Overleaf's plumbing, overleaf.js)
// runs in the page; Key's citation finder picks the works (office.citation.pick, as for Word,
// LibreOffice and the extension); the \cite command goes in at the cursor (or replaces the one
// the cursor is in, which the finder opens on) and the works' BibTeX into the project's .bib
// file, merged by Key (library.bibliography.upsert), without a reload. When the .bib cannot be written, its entries go on the clipboard and Key says so.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** The extension's page scripts, in the order its worker injects them (background.js). */
export const PAGE_SCRIPTS = ["citation-links.js", "model.js", "editor.js", "overleaf.js", "google-docs.js", "adapters.js", "document-scan.js"];

/** An Overleaf project's address (`https://www.overleaf.com/project/<id>`), or "" for any other
 *  page: the extension's own test (model.js `overleafProject`). */
export function overleafProject(url: string | undefined): string {
  try {
    const u = new URL(String(url ?? ""));
    const project = u.pathname.match(/^\/project\/[^/]+/)?.[0];
    return (u.hostname === "overleaf.com" || u.hostname.endsWith(".overleaf.com")) && project ? u.origin + project : "";
  } catch {
    return "";
  }
}

export interface PageRunner {
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>;
}
export interface CiteItem { id: string; [option: string]: unknown }
export interface OverleafCiteDeps {
  /** The extension's built folder (dist/chrome, or the app's copy of it). */
  scriptsFolder(): string | undefined;
  /** Key's citation finder over Key: the picked works in order, null when it was closed, and
   *  [] when the person removed the citation it was opened on (`initial`, to edit). */
  pick(workspaceId: string, initial?: CiteItem[]): Promise<CiteItem[] | null>;
  /** The library works with these citation keys, in order (null: none has the key). */
  keySources(keys: string[], workspaceId: string): Promise<(string | null)[]>;
  /** The citation as the extension gets it (`/cite`): text, keys, BibTeX, links. */
  cite(ids: string[], workspaceId: string, items: CiteItem[]): Promise<Record<string, unknown>>;
  /** The project's .bib text with the works' entries merged in (`/bibtex`). */
  bibliography(existing: string, incoming: string, workspaceId: string): Promise<{ text: string }>;
  /** The .bib file chosen for this project before, if any. */
  chosenBibliography(project: string): Promise<string | undefined>;
  rememberBibliography(project: string, file: string): Promise<void>;
  /** Several .bib files and none chosen yet: the person picks one (undefined: cancelled). */
  chooseBibliography(files: string[]): Promise<string | undefined>;
  copy(text: string): void;
}
export interface OverleafCiteResult { inserted: boolean; removed?: boolean; notice?: string }

let scripts: { folder: string; code: string } | undefined;
async function pageScripts(folder: string): Promise<string> {
  if (scripts?.folder === folder) return scripts.code;
  const parts = await Promise.all(PAGE_SCRIPTS.map((name) => readFile(join(folder, name), "utf8")));
  scripts = { folder, code: `${parts.join("\n;\n")}\n;true` };
  return scripts.code;
}

/** Runs one of the extension's page operations (adapters.js `adapterOperation`); a failure in
 *  the page comes back as data, then as an Error here. */
async function operation<T>(page: PageRunner, name: string, args: Record<string, unknown>): Promise<T> {
  const code = `Promise.resolve().then(() => globalThis.KeyBrowser.adapterOperation(${JSON.stringify(name)}, ${JSON.stringify(args)})).then((result) => ({ result }), (error) => ({ error: String(error?.message ?? error) }))`;
  const answer = (await page.executeJavaScript(code, true)) as { result?: T; error?: string } | undefined;
  if (answer?.error) throw new Error(answer.error);
  if (answer?.result === undefined || answer.result === null) throw new Error("The Overleaf page did not answer");
  return answer.result;
}

export async function citeInOverleaf(page: PageRunner, url: string, workspaceId: string, deps: OverleafCiteDeps): Promise<OverleafCiteResult> {
  const project = overleafProject(url);
  if (!project) throw new Error("Open an Overleaf project to cite in it");
  const folder = deps.scriptsFolder();
  if (!folder) throw new Error("Key’s browser extension files are missing from this copy of Key");
  if (!(await page.executeJavaScript(`typeof globalThis.KeyBrowser?.adapterOperation === "function"`))) await page.executeJavaScript(await pageScripts(folder));
  // The cursor in the TeX file, kept while the person picks.
  const saved = await operation<{ handle: string; overleaf?: { files: string[] }; at?: { format: string; keys?: string[] } }>(page, "save", {});
  if (!saved.overleaf) {
    await operation(page, "cancel", { handle: saved.handle }).catch(() => undefined);
    throw new Error("Click into your .tex file in Overleaf, then choose Cite again");
  }
  let handed = false;
  try {
    // The cursor in a \cite command: the finder opens on its works, by their citation keys, and
    // the answer replaces the command (its name and notes kept), or Remove citation takes it out.
    // A key the library does not have stops it, so no work leaves the citation unseen.
    const keys = saved.at?.format === "latex" ? (saved.at.keys ?? []) : [];
    let initial: CiteItem[] | undefined;
    if (keys.length) {
      const ids = await deps.keySources(keys, workspaceId);
      const missing = keys.filter((_, i) => !ids[i]);
      if (missing.length) throw new Error(`This library has no work with the key${missing.length === 1 ? "" : "s"} ${missing.join(", ")}. Add ${missing.length === 1 ? "it" : "them"} to the library, then try again.`);
      initial = ids.map((id) => ({ id: id! }));
    }
    const items = await deps.pick(workspaceId, initial);
    if (initial && items && !items.length) {
      handed = true;
      await operation(page, "remove", { handle: saved.handle });
      return { inserted: false, removed: true };
    }
    if (!items?.length) return { inserted: false };
    const files = saved.overleaf.files;
    const remembered = await deps.chosenBibliography(project);
    let bibliography = remembered && files.includes(remembered) ? remembered : files.length === 1 ? files[0] : undefined;
    if (!bibliography && files.length > 1) {
      bibliography = await deps.chooseBibliography(files);
      if (!bibliography) return { inserted: false };
    }
    const citation = await deps.cite(items.map((i) => i.id), workspaceId, items);
    handed = true;
    const settings = { plainFormat: "latex", citeCommand: "cite", bibliography: bibliography ?? "" };
    let answer = await operation<{ pendingBibliography?: boolean; existing?: string; incoming?: string; handle?: string; clipboardText?: string; notice?: string }>(page, "insert", { handle: saved.handle, citation, settings, ...(initial ? { edit: true } : {}) });
    if (answer.pendingBibliography) {
      try {
        const merged = await deps.bibliography(String(answer.existing ?? ""), String(answer.incoming ?? ""), workspaceId);
        answer = await operation(page, "bibliography", { handle: answer.handle ?? saved.handle, text: merged.text });
      } catch (error) {
        answer = await operation(page, "bibliography", { handle: answer.handle ?? saved.handle, error: error instanceof Error ? error.message : String(error) });
      }
    }
    if (bibliography) await deps.rememberBibliography(project, bibliography).catch(() => undefined);
    if (answer.clipboardText) {
      deps.copy(answer.clipboardText);
      return { inserted: true, notice: `Citation inserted. ${answer.notice ? `${String(answer.notice).replace(/\.?$/, ".")} ` : ""}Its BibTeX entry is on the clipboard: paste it into your .bib file.` };
    }
    return { inserted: true, ...(answer.notice ? { notice: String(answer.notice) } : {}) };
  } finally {
    if (!handed) await operation(page, "cancel", { handle: saved.handle }).catch(() => undefined);
  }
}
