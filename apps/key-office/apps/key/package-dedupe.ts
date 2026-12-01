// Bare imports Vite resolves from this package for every importer (`resolve.dedupe`): one copy of
// React and the kit, and the dependencies of plugin packages (plugins/<id>, outside this package,
// docs/architecture/plugin-packages.md §4), which have no node_modules of their own. A package
// importing a new dependency adds it here and to tsconfig.json's `paths`.
export const DEDUPE = [
  "react", "react-dom", "pdfjs-dist", "@tanstack/react-virtual", "@key/design-system",
  // org.key.agent's code blocks (ui/markdown.tsx).
  "@codemirror/lang-css", "@codemirror/lang-html", "@codemirror/lang-javascript", "@codemirror/lang-json", "@codemirror/lang-markdown",
  "@codemirror/lang-python", "@codemirror/lang-sql", "@codemirror/lang-xml", "@codemirror/lang-yaml", "@codemirror/language",
  "@codemirror/legacy-modes", "@lezer/common", "@lezer/highlight",
  // org.key.agent's tool tests (an MCP client).
  "@modelcontextprotocol/sdk",
];
