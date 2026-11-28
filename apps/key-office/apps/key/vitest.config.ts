import { defineConfig } from "vitest/config";
import { resolve } from "node:path";
export default defineConfig({
  // As in the renderer build: the reader's shared UI (ui/dismiss …) with one React.
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@key-reader": resolve(__dirname, "../../../key/src"),
      "@key/docx-ui": resolve(__dirname, "../../../../vendor/key-docx/packages/key-docx-ui/src"),
      "@tauri-apps/api/core": resolve(__dirname, "src/renderer/tauri-shim.ts"),
      "@tauri-apps/api/event": resolve(__dirname, "src/renderer/events-shim.ts"),
    },
  },
  test: { include: ["src/**/*.test.{ts,tsx}"], environment: "node" },
});
