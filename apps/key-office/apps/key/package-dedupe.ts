import { resolve } from "node:path";
import type { Plugin } from "vite";

// Bare imports Vite resolves from this package for every importer (`resolve.dedupe`): one copy of
// React and the kit, and the dependencies of plugin packages (plugins/<id>, outside this package,
// docs/architecture/plugin-packages.md §4), which have no node_modules of their own. A package
// importing a new dependency adds it here and to tsconfig.json's `paths`.
export const DEDUPE = [
  "react", "react-dom", "pdfjs-dist", "@tanstack/react-virtual", "@key/design-system",
  // org.key.library's tag manager (ui/TagManager.tsx).
  "motion",
  // org.key.agent's code blocks (ui/markdown.tsx).
  "@codemirror/lang-css", "@codemirror/lang-html", "@codemirror/lang-javascript", "@codemirror/lang-json", "@codemirror/lang-markdown",
  "@codemirror/lang-python", "@codemirror/lang-sql", "@codemirror/lang-xml", "@codemirror/lang-yaml", "@codemirror/language",
  "@codemirror/legacy-modes", "@lezer/common", "@lezer/highlight",
  // org.key.files' text and code editor and its terminal.
  "@codemirror/autocomplete", "@codemirror/commands", "@codemirror/search", "@codemirror/state", "@codemirror/view",
  "@xterm/xterm", "@xterm/addon-fit", "@xterm/addon-web-links",
  // org.key.api's MCP server and org.key.agent's tool tests.
  "@modelcontextprotocol/sdk",
  // org.key.notes's editor (ui/note-editor).
  "@tiptap/core", "@tiptap/pm", "@tiptap/react", "@tiptap/starter-kit", "@tiptap/suggestion", "@tiptap/markdown", "@tiptap/extensions",
  "@tiptap/extension-code-block", "@tiptap/extension-image", "@tiptap/extension-list", "@tiptap/extension-table",
];

/** The same packages as aliases, for a build whose root is inside a plugin package (its
 *  specimen): `dedupe` resolves from the root, which has no node_modules there. */
const modules = resolve(__dirname, "../../node_modules");
export const PACKAGE_ALIASES: Record<string, string> = {
  ...Object.fromEntries(DEDUPE.filter((name) => name !== "@key/design-system" && name !== "pdfjs-dist").map((name) => [name, resolve(modules, name)])),
  "@key/design-system": resolve(__dirname, "../../packages/design-system/src"),
  "pdfjs-dist": resolve(__dirname, "node_modules/pdfjs-dist"),
};

/** For a build whose root is inside a plugin package (the review specimen): the packages'
 *  dependencies resolve as if this package imported them, subpaths and export maps included
 *  (`@tiptap/react/menus`), which directory aliases cannot do. */
export function packageDependencies(): Plugin {
  const importer = resolve(__dirname, "src/renderer/index.tsx");
  return {
    name: "key-package-dependencies",
    enforce: "pre",
    resolveId(source, from, options) {
      if (!from || from.startsWith(__dirname) || !DEDUPE.some((name) => source === name || source.startsWith(`${name}/`))) return null;
      return this.resolve(source, importer, { ...options, skipSelf: true });
    },
  };
}
