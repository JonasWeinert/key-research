import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { DEDUPE } from "./package-dedupe";
import { packageFilesIndex } from "./package-files-plugin";

// Development-only renderer specimen. It does not launch Electron or contact the host.
export default defineConfig({
  root: resolve(__dirname, "src/renderer"),
  base: "./",
  plugins: [react(), packageFilesIndex()],
  resolve: {
    dedupe: DEDUPE,
    alias: {
      "@key-reader": resolve(__dirname, "../../../../plugins/org.key.pdf/ui/reader"),
      "@key/docx-ui": resolve(__dirname, "../../../../plugins/org.key.office/ui/docx-ui/src"),
      "@key/office-kit": resolve(__dirname, "../../../../plugins/org.key.office/ui/office-kit/src"),
      "@key/pptx-ui": resolve(__dirname, "../../../../plugins/org.key.office/ui/pptx-ui/src"),
      "@tauri-apps/api/core": resolve(__dirname, "src/renderer/tauri-shim.ts"),
      "@tauri-apps/api/event": resolve(__dirname, "src/renderer/events-shim.ts"),
    },
  },
  build: { rollupOptions: { input: resolve(__dirname, "src/renderer/web-specimen.html") } },
});
