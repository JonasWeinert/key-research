import { basename } from "node:path";
import type { Plugin } from "vite";

/** One built chunk, as much of Rollup's OutputChunk as the check reads. */
export interface ChunkInfo {
  fileName: string;
  /** Rollup's chunk name (a lazy chunk's: its module's file name). */
  name: string;
  /** A page's entry: its HTML file's name (index, pdf, launcher, design-system). */
  page?: string;
  /** Holds the shell's start-up (src/renderer/index.tsx), whatever chunk Rollup put it in. */
  shell?: boolean;
  imports: readonly string[];
  dynamicImports: readonly string[];
  /** Vite's: the stylesheets this chunk brings with it. */
  css: readonly string[];
}

/** The renderer's page that is the shell (index.html); every other page must stay apart from it. */
export const SHELL_PAGE = "index";

/**
 * Lazy chunks, by name, allowed to reach the shell's entry chunk although another page can load
 * them, each with why. Empty, and meant to stay so.
 *
 * Why a lazy chunk can end up importing the shell's entry: Rollup (4.62) notes a lazy import only
 * under the first entry whose modules reach it, and its entries are sorted by file name, so the
 * shell (index.html) finds the plugins' lazy tabs before the PDF tab's lazily loaded plugin-index
 * does. It then counts those tabs as loaded only after the shell, and a shell module they import
 * that plugin-index does not goes into the shell's entry chunk. So lazily loaded UI takes from the
 * shell what plugin-index's modules also hold (the contribution points, the command registry), or
 * a seam (`org.key.shell.*`, contributions/seams.ts), never a module only the shell imports.
 */
export const REVIEWED_LAZY = new Map<string, string>();

/**
 * Which other pages (pdf.html, launcher.html, design-system.html) can reach the shell's entry
 * chunk or its own stylesheets, through static imports or lazy ones. A page that reaches them
 * runs the shell's start-up and paints with the main window's stylesheets (a PDF tab once drew a
 * second shell this way: plugin-index → NoteEditor → the shell's entry chunk). Each finding is
 * the path from the page to what it reached; paths through a REVIEWED_LAZY chunk are left out.
 */
export function shellLeaks(chunks: readonly ChunkInfo[], reviewed: ReadonlyMap<string, string> = REVIEWED_LAZY): string[] {
  const byFile = new Map(chunks.map((c) => [c.fileName, c]));
  const shell = new Set(chunks.filter((c) => c.shell || c.page === SHELL_PAGE).map((c) => c.fileName));
  const entry = chunks.find((c) => c.page === SHELL_PAGE);
  if (!entry) return [];
  // The shell's own stylesheets: the ones its chunks bring that no other page's entry brings too.
  const shared = new Set(chunks.filter((c) => c.page && c.page !== SHELL_PAGE).flatMap((c) => c.css));
  const shellCss = new Set(chunks.filter((c) => shell.has(c.fileName)).flatMap((c) => c.css).filter((f) => !shared.has(f)));
  const found: string[] = [];
  for (const page of chunks.filter((c) => c.page && c.page !== SHELL_PAGE)) {
    const seen = new Map<string, string[]>([[page.fileName, [page.fileName]]]);
    const queue = [page.fileName];
    while (queue.length) {
      const file = queue.shift()!;
      const chunk = byFile.get(file);
      if (!chunk) continue;
      const path = seen.get(file)!;
      for (const css of chunk.css) if (shellCss.has(css)) found.push(`${page.page}: ${[...path, css].join(" → ")}`);
      for (const next of [...chunk.imports, ...chunk.dynamicImports]) {
        if (shell.has(next)) {
          found.push(`${page.page}: ${[...path, next].join(" → ")}`);
          continue;
        }
        // A reviewed lazy chunk loads only on the shell's own content: nothing past it loads here.
        if (seen.has(next) || reviewed.has(byFile.get(next)?.name ?? "")) continue;
        seen.set(next, [...path, next]);
        queue.push(next);
      }
    }
  }
  return found;
}

/** Fails the renderer's build when another page can reach the shell's entry (see shellLeaks). */
export function entryIsolation(): Plugin {
  return {
    name: "key-entry-isolation",
    apply: "build",
    generateBundle(_options, bundle) {
      const chunks: ChunkInfo[] = [];
      for (const out of Object.values(bundle)) {
        if (out.type !== "chunk") continue;
        const meta = (out as { viteMetadata?: { importedCss?: Set<string> } }).viteMetadata;
        const page = out.isEntry && out.facadeModuleId?.endsWith(".html") ? basename(out.facadeModuleId, ".html") : undefined;
        const shell = Object.keys(out.modules).some((id) => id.replace(/\\/g, "/").endsWith("/apps/key/src/renderer/index.tsx"));
        chunks.push({ fileName: out.fileName, name: out.name, page, shell, imports: out.imports, dynamicImports: out.dynamicImports, css: [...(meta?.importedCss ?? [])] });
      }
      const leaks = shellLeaks(chunks);
      if (leaks.length)
        this.error(
          `Pages other than the shell reach the shell's start-up or its stylesheets. The last lazy chunk on each path imports a module only the shell imports: give it that through a seam (org.key.shell.*, contributions/seams.ts) or from a module plugin-index also loads (see REVIEWED_LAZY in entry-isolation-plugin.ts):\n  ${leaks.join("\n  ")}`,
        );
    },
  };
}
