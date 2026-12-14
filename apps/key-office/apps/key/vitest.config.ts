import { defineConfig } from "vitest/config";
import { resolve } from "node:path";
import { DEDUPE } from "./package-dedupe";
import { writePackageFilesIndex } from "./package-files-plugin";
// Settings › Plugins counts each package's source files from this index (package-files-plugin.ts).
writePackageFilesIndex();
export default defineConfig({
  // As in the renderer build: the reader's shared UI (ui/dismiss …) with one React.
  resolve: {
    dedupe: DEDUPE,
    alias: {
      electron: resolve(__dirname, "../../node_modules/electron"),
      "@key-reader": resolve(__dirname, "../../../../plugins/org.key.pdf/ui/reader"),
      "@key/docx-ui": resolve(__dirname, "../../../../plugins/org.key.office/ui/docx-ui/src"),
      "@key/office-kit": resolve(__dirname, "../../../../plugins/org.key.office/ui/office-kit/src"),
      "@key/pptx-ui": resolve(__dirname, "../../../../plugins/org.key.office/ui/pptx-ui/src"),
      "@tauri-apps/api/core": resolve(__dirname, "src/renderer/tauri-shim.ts"),
      "@tauri-apps/api/event": resolve(__dirname, "src/renderer/events-shim.ts"),
    },
  },
  // JSX as the app builds it (automatic runtime), also in plugin packages' files, which no
  // tsconfig above them describes.
  esbuild: { jsx: "automatic" },
  // Every action is decided by the real kernel (crates/key-kernel), built once per run.
  // Plugin packages (plugins/<id>) sit outside this package; their tests beside them.
  server: { fs: { allow: [resolve(__dirname, "../../../..")] } },
  test: { include: ["src/**/*.test.{ts,tsx}", "../../../../plugins/org.key.*/tests/**/*.test.{ts,tsx}", "../../../../plugins/org.key.office/ui/*/src/**/*.test.{ts,tsx}"], environment: "node", hookTimeout: 30_000, globalSetup: ["src/main/kernel/test-global.ts"], setupFiles: ["src/main/kernel/test-setup.ts"] },
});
