import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { packageDependencies } from "./package-dedupe";

// Development-only review specimen (plugins/org.key.review/specimen): the review tab over a
// fixture, for scripts/review-specimen.cjs. It does not launch Electron or contact the host.
const specimen = resolve(__dirname, "../../../../plugins/org.key.review/specimen");
export default defineConfig({
  root: specimen,
  base: "./",
  // Its root is inside a plugin package: the packages' dependencies resolve from this one.
  plugins: [react(), packageDependencies()],
  resolve: {
    dedupe: ["react", "react-dom", "pdfjs-dist"],
    alias: {
      "@key-reader": resolve(__dirname, "../../../../plugins/org.key.pdf/ui/reader"),
      "@key/design-system": resolve(__dirname, "../../packages/design-system/src"),
      "@key/docx-ui": resolve(__dirname, "../../../../plugins/org.key.office/ui/docx-ui/src"),
      "@key/office-kit": resolve(__dirname, "../../../../plugins/org.key.office/ui/office-kit/src"),
      "@key/pptx-ui": resolve(__dirname, "../../../../plugins/org.key.office/ui/pptx-ui/src"),
      "@tauri-apps/api/core": resolve(__dirname, "src/renderer/tauri-shim.ts"),
      "@tauri-apps/api/event": resolve(__dirname, "src/renderer/events-shim.ts"),
      "pdfjs-dist": resolve(__dirname, "node_modules/pdfjs-dist"),
      react: resolve(__dirname, "../../node_modules/react"),
      "react-dom": resolve(__dirname, "../../node_modules/react-dom"),
    },
  },
  build: { rollupOptions: { input: resolve(specimen, "index.html") } },
  server: { host: "127.0.0.1", port: 5219, strictPort: true, fs: { allow: [resolve(__dirname, "../../../..")] } },
});
