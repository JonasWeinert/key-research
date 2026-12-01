import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
// The agent inside Key's shell over a mocked window.keyAgent (scripts/agent-specimen.cjs captures it).
// Static, mocked-host entry only; no development server.
export default defineConfig({
  root: resolve(__dirname, "src/renderer"), base: "./", plugins: [react()],
  resolve: {
    dedupe: ["react", "react-dom", "pdfjs-dist", "@tanstack/react-virtual", "@key/design-system"],
    alias: {
      "@key-reader": resolve(__dirname, "../../../key/src"),
      "@key/docx-ui": resolve(__dirname, "../../packages/docx-ui/src"),
      "@key/office-kit": resolve(__dirname, "../../packages/office-kit/src"),
      "@key/pptx-ui": resolve(__dirname, "../../packages/pptx-ui/src"),
      "@tauri-apps/api/core": resolve(__dirname, "src/renderer/tauri-shim.ts"),
      "@tauri-apps/api/event": resolve(__dirname, "src/renderer/events-shim.ts"),
    },
  },
  build: { outDir: process.env.KEY_AGENT_SPECIMEN_OUT ?? "/tmp/key-agent-specimen", emptyOutDir: true, rollupOptions: { input: resolve(__dirname, "src/renderer/agent-specimen.html") } },
});
