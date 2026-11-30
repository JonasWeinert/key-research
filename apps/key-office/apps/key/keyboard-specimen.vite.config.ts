import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

// Development-only renderer specimen. It does not launch Electron or contact the host.
export default defineConfig({
  root: resolve(__dirname, "src/renderer"),
  base: "./",
  plugins: [react()],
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
  build: { rollupOptions: { input: resolve(__dirname, "src/renderer/keyboard-specimen.html") } },
  server: { host: "127.0.0.1", port: 5215, strictPort: true },
});
