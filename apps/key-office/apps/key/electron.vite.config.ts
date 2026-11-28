import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
export default defineConfig({
  main: { build: { externalizeDeps: false } },
  preload: {
    build: {
      externalizeDeps: false,
      // web-signin runs in browser pages (session.registerPreloadScript in main/browser/sign-in.ts).
      rollupOptions: { input: { index: resolve(__dirname, "src/preload/index.ts"), "web-signin": resolve(__dirname, "src/preload/web-signin.ts"), "test-clipboard": resolve(__dirname, "src/preload/test-clipboard.ts") } },
    },
  },
  renderer: {
    plugins: [react()],
    resolve: {
      dedupe: ["react", "react-dom"],
      alias: {
        "@key-reader": resolve(__dirname, "../../../key/src"),
        // The DOCX editor's UI (vendor/key-docx, Key's WordCraft fork), from source, on the
        // app's own React (`dedupe` above).
        "@key/docx-ui": resolve(__dirname, "../../../../vendor/key-docx/packages/key-docx-ui/src"),
        "@tauri-apps/api/core": resolve(
          __dirname,
          "src/renderer/tauri-shim.ts",
        ),
        "@tauri-apps/api/event": resolve(
          __dirname,
          "src/renderer/events-shim.ts",
        ),
      },
    },
    server: { port: 5199 },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, "src/renderer/index.html"),
          pdf: resolve(__dirname, "src/renderer/pdf.html"),
          launcher: resolve(__dirname, "src/renderer/launcher.html"),
          designSystem: resolve(__dirname,"src/renderer/design-system.html"),
        },
      },
    },
  },
});
