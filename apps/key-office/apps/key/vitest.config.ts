import { defineConfig } from "vitest/config";
import { resolve } from "node:path";
export default defineConfig({
  // As in the renderer build: the reader's shared UI (ui/dismiss …) with one React.
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@key-reader": resolve(__dirname, "../../../key/src"),
      "@key/docx-ui": resolve(__dirname, "../../packages/docx-ui/src"),
      "@key/office-kit": resolve(__dirname, "../../packages/office-kit/src"),
      "@key/pptx-ui": resolve(__dirname, "../../packages/pptx-ui/src"),
      "@tauri-apps/api/core": resolve(__dirname, "src/renderer/tauri-shim.ts"),
      "@tauri-apps/api/event": resolve(__dirname, "src/renderer/events-shim.ts"),
    },
  },
  // Every action is decided by the real kernel (crates/key-kernel), built once per run.
  // Plugin packages (plugins/<id>) sit outside this package; their tests beside them.
  // Their JSX too: outside this package no tsconfig sets the automatic runtime for esbuild.
  esbuild: { jsx: "automatic" },
  server: { fs: { allow: [resolve(__dirname, "../../../..")] } },
  test: { include: ["src/**/*.test.{ts,tsx}", "../../../../plugins/org.key.*/tests/**/*.test.{ts,tsx}"], environment: "node", globalSetup: ["src/main/kernel/test-global.ts"], setupFiles: ["src/main/kernel/test-setup.ts"] },
});
